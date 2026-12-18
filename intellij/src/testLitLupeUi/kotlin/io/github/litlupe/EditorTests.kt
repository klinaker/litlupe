package io.github.litlupe

import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.invokeAction
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.ui.components.elements.dialog
import com.intellij.driver.sdk.ui.components.elements.textField
import com.intellij.driver.sdk.ui.ui
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.appendText
import kotlin.io.path.div

class RenameTest : EditorTest(Fixture.RENAME) {
    @Test
    fun projectRename() =
        scenario {
            val renamed = sources(Path.of("src/testLitLupeUi/expected"))
            for (tag in listOf("</save-button", "<save-button")) {
                println("Project rename from $tag")
                at(tag, 5)
                choose("RenameElement", "Rename Lit element across project") {
                    timed("Confirm rename") {
                        driver.ui.dialog(title = "Rename Lit element across project") {
                            val input = textField()
                            check(input.text == "save-button")
                            input.text = "save-confirm"
                            driver.withContext(EDT) { utility<Probe>().confirm(input.component) }
                        }
                    }
                    checkFiles(renamed)
                }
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

@Order(1)
class StartupTest : EditorTest(Fixture.STARTUP) {
    @Test
    fun automaticStartup() =
        scenario {
            checkFiles(original)
            val message = "<ul> implicitly closes <p>. Place </p> before <ul>."
            awaitDiagnostics { message in it }
            at("<p>Items", 1)
            withFocusedEditor {
                action("ShowErrorDescription")
                timed("Tooltip wait") {
                    waitFor("literal HTML tags in the diagnostic tooltip", operationTimeout, pollInterval) {
                        driver.withContext(EDT) { utility<DiagnosticProbe>().showsTooltip(message) }
                    }
                }
                actions.appendText("Verified tooltip: $message\n")
            }
        }
}

class NavigationTest : EditorTest(Fixture.NAVIGATION) {
    @Test
    fun declarations() =
        scenario {
            val manager = driver.service<FileEditorManager>(driver.singleProject())
            val button = original.getValue("button.ts")
            for ((source, declaration) in listOf(
                "<save-button" to "SaveButton",
                "</save-button" to "SaveButton",
                ".busy" to "busy",
            )) {
                println("Go to Declaration from $source")
                at(source, 3)
                action("GotoDeclaration")
                val offset = button.indexOf(declaration)
                check(offset >= 0)
                timed("Declaration wait") {
                    waitFor("button.ts at $declaration ($offset)", operationTimeout, pollInterval) {
                        driver.withContext(EDT) {
                            val target = manager.getSelectedTextEditor() ?: return@withContext false
                            Path.of(target.getVirtualFile().getPath()) == src / "button.ts" &&
                                target.getCaretModel().getOffset() == offset
                        }
                    }
                }
                reopenApp()
            }
        }
}

class CompletionTest : EditorTest(Fixture.COMPLETION) {
    @Test
    fun completeProperty() =
        scenario {
            val partial = original.getValue("app.ts")
            at(".bu></save-button>", 3)
            check(app.getDocument().getText() == partial)
            withFocusedEditor {
                chooseBusy()
                checkFiles(original + ("app.ts" to partial.replace(".bu>", ".busy>")))
            }
        }

    private fun chooseBusy() {
        action("CodeCompletion")
        try {
            timed("Completion wait") {
                waitFor("busy completion", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<Probe>().selectCompletion(app, "busy") }
                }
            }
        } finally {
            val entries = driver.withContext(EDT) { utility<Probe>().completions(app) }
            actions.appendText("Completion lookup:\n$entries\n")
        }
        action("EditorChooseLookupItem")
    }
}

class QuickFixTest : EditorTest(Fixture.QUICK_FIX) {
    @Test
    fun correctProperty() =
        scenario {
            at(".busi", 3)
            choose("ShowIntentionActions", "Change property to '.busy'") {
                checkFiles(original + ("app.ts" to original.getValue("app.ts").replace(".busi", ".busy")))
            }
            awaitDiagnostics()
            action("\$Undo")
            checkFiles(original)
            awaitDiagnostics()
        }
}

class MissingImportTest : EditorTest(Fixture.MISSING_IMPORT) {
    @Test
    fun importElement() =
        scenario {
            val text = original.getValue("app.ts")
            val statement = """import "./button.js";"""
            val fixed = text.replace("from 'lit';", "from 'lit';\n$statement")
            val warning = "Missing import for <save-button>"
            awaitDiagnostics { warning in it }
            at("<save-button", 3)
            choose("ShowIntentionActions", "Import <save-button> from module \"./button.js\"") {
                checkFiles(original + ("app.ts" to fixed))
            }
            awaitDiagnostics { warning !in it }
            action("\$Undo")
            checkFiles(original)
            awaitDiagnostics { warning in it }
        }
}

class EventListenerTest : EditorTest(Fixture.EVENTS) {
    @Test
    fun correctListener() =
        scenario {
            val source = original.getValue("app.ts")
            val corrected = source.replace("@clik=", "@click=")
            awaitListeners(source)
            at("@clik", 3)
            choose("ShowIntentionActions", "Change event to '@click'") {
                checkFiles(original + ("app.ts" to corrected))
            }
            awaitListeners(corrected)
            action("\$Undo")
            checkFiles(original)
            awaitListeners(source)
        }

    private fun awaitListeners(text: String) {
        val typo = text.indexOf("@clik=") + 1
        // Both inspections must have caught up with the edit before checking for absent warnings.
        val malformed = text.indexOf("@input")
        val expectedWarning = "$malformed..${malformed + 6} Attribute @input is not allowed here"
        val bindingWarning = Regex(""" Attribute [@?.]\S* is not allowed here""")
        val handler = text.indexOf("@blur") + 1
        awaitHighlights("HTML and LitLupe binding diagnostics (typo present = ${typo > 0})") { snapshot ->
            "Attribute badattr is not allowed here" in snapshot &&
                "Unknown property 'valeu'" in snapshot &&
                "is not assignable to 'boolean'" in snapshot &&
                snapshot.lineSequence().singleOrNull(bindingWarning::containsMatchIn) == expectedWarning &&
                "$handler..${handler + 4} You are setting up an event listener with a non-callable type" in snapshot &&
                if (typo > 0) {
                    "$typo..${typo + 4} Unknown event 'clik'" in snapshot
                } else {
                    "Unknown event" !in snapshot
                }
        }
    }
}

class BindingDeclarationTest : EditorTest(Fixture.DECLARATION) {
    @Test
    fun declareAcrossFiles() =
        scenario {
            val button = original.getValue("button.ts")
            val accessors =
                listOf(
                    "\t#numItems: number | undefined;",
                    "",
                    "\tget numItems() {",
                    "\t\treturn this.#numItems;",
                    "\t}",
                    "",
                    "\tset numItems(value: number | undefined) {",
                    "\t\tthis.#numItems = value;",
                    "\t}",
                ).joinToString("\n")
            val implemented = original + ("button.ts" to button.replaceFirst("{", "{\n$accessors\n"))
            val doc = "changes.\n * @prop {Number} numItems\n */"
            val documented = original + ("button.ts" to button.replaceFirst("changes. */", doc))
            val both =
                documented + (
                    "panel.ts" to
                        """
                        import { LitElement } from 'lit';
                        import { property, customElement } from 'lit/decorators.js';

                        @customElement('info-panel')
                        export class InfoPanel extends LitElement {
                          @property({ type: Boolean, attribute: 'is-ready' })
                          accessor isReady = false;
                        }
                        """.trimIndent() + "\n"
                )

            fun verify(files: Map<String, String>) {
                checkFiles(files)
                awaitDiagnostics { messages ->
                    ("Unknown property 'numitems'" in messages) == (files == original) &&
                        ("Unknown attribute 'is-ready'" in messages) == (files != both)
                }
            }

            fun confirmHistory(
                name: String,
                expected: Map<String, String>,
            ) {
                // IDEA asks for confirmation because the command changed another file.
                timed("Confirm $name") {
                    driver.invokeAction("\$$name", now = false, component = editorComponent())
                    driver.ui.dialog(title = name) {
                        val ok = okButton.component
                        driver.withContext(EDT) { utility<Probe>().confirm(ok) }
                    }
                }
                actions.appendText("Confirmed $name\n")
                verify(expected)
            }

            fun applyFix(
                token: String,
                title: String,
                before: Map<String, String>,
                after: Map<String, String>,
            ) {
                at(token, 3)
                choose("ShowIntentionActions", title) {
                    verify(after)
                }
                confirmHistory("Undo", before)
                confirmHistory("Redo", after)
            }

            verify(original)
            applyFix(".numItems", "Add getter and setter 'numItems: number' to SaveButton", original, implemented)
            confirmHistory("Undo", original)
            applyFix(".numItems", "Document property 'numItems: number' on SaveButton", original, documented)
            applyFix("?is-ready", "Add reactive property 'isReady: boolean' to InfoPanel", documented, both)
        }
}
