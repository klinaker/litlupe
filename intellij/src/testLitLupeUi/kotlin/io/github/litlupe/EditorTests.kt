package io.github.litlupe

import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.invokeAction
import com.intellij.driver.sdk.openFile
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.ui.components.common.editor
import com.intellij.driver.sdk.ui.components.elements.dialog
import com.intellij.driver.sdk.ui.components.elements.textField
import com.intellij.driver.sdk.ui.ui
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.appendText
import kotlin.io.path.div
import kotlin.time.Duration.Companion.milliseconds

class RenameTest : EditorTest() {
    @Test
    fun projectRename() = scenario {
        val renamed = sources(Path.of("src/testLitLupeUi/expected"))
        for (tag in listOf("</save-button", "<save-button")) {
            println("Project rename from $tag")
            at(tag, 5)
            action("RenameElement")
            choose("Rename Lit element across project")
            driver.ui.dialog(title = "Rename Lit element across project") {
                val input = textField()
                check(input.text == "save-button")
                input.text = "save-confirm"
                driver.withContext(EDT) { utility<Probe>().confirm(input.component) }
            }
            checkFiles(renamed)
            action("\$Undo")
            checkFiles(original)
            action("\$Redo")
            checkFiles(renamed)
            action("\$Undo")
            checkFiles(original)
            awaitDiagnostics()
        }
    }
}

class StartupTest : EditorTest() {
    @Test
    fun automaticStartup() = scenario(Fixture.TYPO) {
        checkFiles(original)
    }
}

class NavigationTest : EditorTest() {
    @Test
    fun declarations() = scenario {
        val manager = driver.service<FileEditorManager>(driver.singleProject())
        val button = original.getValue("button.ts")
        for ((source, declaration) in listOf("<save-button" to "SaveButton", "</save-button" to "SaveButton", ".busy" to "busy")) {
            println("Go to Declaration from $source")
            at(source, 3)
            action("GotoDeclaration")
            val offset = button.indexOf(declaration)
            check(offset >= 0)
            waitFor("button.ts at $declaration ($offset)", operationTimeout, 200.milliseconds) {
                driver.withContext(EDT) {
                    val target = manager.getSelectedTextEditor() ?: return@withContext false
                    Path.of(target.getVirtualFile().getPath()) == src / "button.ts" &&
                        target.getCaretModel().getOffset() == offset
                }
            }
            driver.openFile("src/app.ts")
        }
    }
}

class CompletionTest : EditorTest() {
    @Test
    fun completeProperty() = scenario(Fixture.COMPLETION) {
        val partial = original.getValue("app.ts")
        at(".bu></save-button>", 3)
        check(app.getDocument().getText() == partial)
        reserveDisplay().use { chooseBusy() }
        checkFiles(original + ("app.ts" to partial.replace(".bu>", ".busy>")))
    }

    private fun chooseBusy() {
        // IDEA dismisses completion in a background editor, including when another test IDE opens.
        val component = driver.ui.editor().component
        waitFor("app.ts has focus", operationTimeout, 200.milliseconds) {
            driver.withContext(EDT) { utility<Probe>().focus(component) }
        }
        action("CodeCompletion")
        try {
            waitFor("busy completion", operationTimeout, 200.milliseconds) {
                driver.withContext(EDT) { utility<Probe>().selectCompletion(app, "busy") }
            }
        } finally {
            val entries = driver.withContext(EDT) { utility<Probe>().completions(app) }
            actions.appendText("Completion lookup:\n$entries\n")
        }
        action("EditorChooseLookupItem")
    }
}

class QuickFixTest : EditorTest() {
    @Test
    fun correctProperty() = scenario(Fixture.TYPO) {
        at(".busi", 3)
        action("ShowIntentionActions")
        choose("Change property to '.busy'", intention = true)
        checkFiles(original + ("app.ts" to original.getValue("app.ts").replace(".busi", ".busy")))
        awaitDiagnostics()
        action("\$Undo")
        checkFiles(original)
        awaitDiagnostics()
    }
}

class EventListenerTest : EditorTest() {
    @Test
    fun correctListener() = scenario(Fixture.EVENTS) {
        val source = original.getValue("app.ts")
        val corrected = source.replace("@clik=", "@click=")
        awaitListeners(source)
        at("@clik", 3)
        action("ShowIntentionActions")
        choose("Change event to '@click'", intention = true)
        checkFiles(original + ("app.ts" to corrected))
        awaitListeners(corrected)
        action("\$Undo")
        checkFiles(original)
        awaitListeners(source)
    }

    private fun awaitListeners(text: String) {
        val typo = text.indexOf("@clik=") + 1
        // Both inspections must have caught up with the edit before checking for absent warnings.
        val malformed = text.indexOf("@input")
        val handler = text.indexOf("@blur") + 1
        awaitHighlights("HTML and LitLupe listener diagnostics (typo present = ${typo > 0})") { snapshot ->
            "Attribute badattr is not allowed here" in snapshot &&
                "$malformed..${malformed + 6} Attribute @input is not allowed here" in snapshot &&
                "$handler..${handler + 4} You are setting up an event listener with a non-callable type" in snapshot &&
                listOf("@change", "@clik", "@click", "@blur").none { "Attribute $it is not allowed here" in snapshot } &&
                if (typo > 0) "$typo..${typo + 4} Unknown event 'clik'" in snapshot
                else "Unknown event" !in snapshot
        }
    }
}

class BindingDeclarationTest : EditorTest() {
    @Test
    fun declareAcrossFiles() = scenario(Fixture.DECLARATION) {
        val documented = original + ("button.ts" to original.getValue("button.ts")
            .replaceFirst("changes. */", "changes.\n * @prop {Number} numItems\n */"))
        val both = documented + ("panel.ts" to """
            import { LitElement } from 'lit';
            import { property, customElement } from 'lit/decorators.js';

            @customElement('info-panel')
            export class InfoPanel extends LitElement {
              @property({ type: Boolean, attribute: 'is-ready' })
              accessor isReady = false;
            }
        """.trimIndent() + "\n")

        fun verify(files: Map<String, String>) {
            checkFiles(files)
            awaitDiagnostics { messages ->
                ("Unknown property 'numitems'" in messages) == (files == original) &&
                    ("Unknown attribute 'is-ready'" in messages) == (files != both)
            }
        }

        fun confirmHistory(name: String) {
            // IDEA asks for confirmation because the command changed another file.
            driver.invokeAction("\$$name", now = false, component = driver.ui.editor().component)
            driver.ui.dialog(title = name) {
                val ok = okButton.component
                driver.withContext(EDT) { utility<Probe>().confirm(ok) }
            }
            actions.appendText("Confirmed $name\n")
        }

        fun applyFix(token: String, title: String, before: Map<String, String>, after: Map<String, String>) {
            at(token, 3)
            action("ShowIntentionActions")
            choose(title, intention = true)
            verify(after)
            confirmHistory("Undo")
            verify(before)
            confirmHistory("Redo")
            verify(after)
        }

        verify(original)
        applyFix(".numItems", "Document property 'numItems: number' on SaveButton", original, documented)
        applyFix("?is-ready", "Add reactive property 'isReady: boolean' to InfoPanel", documented, both)
    }
}
