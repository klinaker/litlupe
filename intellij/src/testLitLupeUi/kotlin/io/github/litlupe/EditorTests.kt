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
import kotlin.io.path.readText

class RenameTest : EditorTest(Fixture.RENAME) {
    private val title = "Rename Lit element across project"

    @Test
    fun projectRename() =
        scenario {
            val renamed = sources(Path.of("src/testLitLupeUi/expected"))
            rejectRename("reset-control")
            val target = (src / "button.ts").toString()
            try {
                driver.withContext(EDT) { utility<RenameProbe>().writable(target, false) }
                rejectRename("save-confirm", readOnly = true)
            } finally {
                driver.withContext(EDT) { utility<RenameProbe>().writable(target, true) }
            }
            for (tag in listOf("</save-button", "<save-button")) {
                println("Project rename from $tag")
                at(tag, 5)
                rename("save-confirm") { checkFiles(renamed) }
                action("\$Undo")
                checkFiles(original)
                action("\$Redo")
                checkFiles(renamed)
                action("\$Undo")
                checkFiles(original)
                awaitDiagnostics()
            }
        }

    private fun rename(
        name: String,
        result: () -> Unit,
    ) = choose("RenameElement", title) {
        timed("Confirm rename to $name") {
            driver.ui.dialog(title = title) {
                val input = textField()
                check(input.text == "save-button")
                input.text = name
                driver.withContext(EDT) { utility<Probe>().confirm(input.component) }
            }
        }
        result()
    }

    private fun rejectRename(
        name: String,
        readOnly: Boolean = false,
    ) {
        fun history() = driver.withContext(EDT) { utility<RenameProbe>().history(app) }
        at("<save-button", 5)
        val before = history()
        rename(name) {
            if (readOnly) {
                waitFor("Cancel read-only target", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<RenameProbe>().cancelReadOnly() }
                }
            }
            val message = "Could not safely rename <save-button>. Check the project and try again."
            waitFor(message, operationTimeout, pollInterval) {
                driver.withContext(EDT) { utility<RenameProbe>().dismissError(title, message) }
            }
        }
        check(history() == before) { "Rejected rename to $name changed Undo or Redo" }
        check(savedSources(src) == original) { "Partial write after rejected rename to $name" }
        checkFiles(original, allBuffers = true)
        awaitDiagnostics()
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
                app = timed("Reopen editor") { driver.openEditor("app.ts") }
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
    fun correctBindingsAndTag() =
        scenario {
            val source = original.getValue("app.ts")
            val field = source.replaceFirst("<input disabld=\${false}>", "<input ?disabled=\${false}>")
            val pair = "<save-buton .busy=\${true}></save-buton>"
            val correctedPair = "<save-button .busy=\${true}></save-button>"
            val fixed = field.replaceFirst(pair, correctedPair)

            fun verify(text: String) {
                checkFiles(original + ("app.ts" to text))
                awaitDiagnostics {
                    it.hasHighlights(text.ranges("unknown-attr") + text.ranges("disabld"), "Unknown attribute '") &&
                        it.hasHighlights(text.ranges("save-buton", "<"), "Unknown tag <")
                }
            }

            fun history(
                before: String,
                after: String,
                title: String,
            ) {
                val items = popup("ShowIntentionActions", "Edit HTML Fragment")
                check(items.none { it.equals(title, ignoreCase = true) }) { "Stale action $title in $items" }
                for ((command, text) in listOf("\$Undo" to before, "\$Redo" to after)) {
                    // Moving clears cached XML intentions. Restore the offset or Undo only moves the caret.
                    driver.withContext(EDT) {
                        val caret = app.getCaretModel()
                        val offset = caret.getOffset()
                        caret.moveToOffset(0)
                        caret.moveToOffset(offset)
                    }
                    action(command)
                    verify(text)
                }
            }

            at(".busi", 3)
            choose("ShowIntentionActions", "Change property to '.busy'") { verify(source.replace(".busi", ".busy")) }
            action("\$Undo")
            verify(source)

            val modifier = "Change attribute to '?disabled'"
            at("disabld", 3)
            choose("ShowIntentionActions", modifier, alongside = "Change attribute to 'data-disabld'") { verify(field) }
            at("?disabled=", 3)
            history(source, field, modifier)

            val tag = "Change tag name to 'save-button'"
            at(pair, 4)
            choose("ShowIntentionActions", tag) { verify(fixed) }
            at(correctedPair, 4)
            history(field, fixed, tag)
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
            val listener = "@input=\${handler}"
            // A shifted range can come from cached diagnostics. Change the control's name in the same edit.
            val edit = "\${handler} badedited"
            val malformed = source.replace("$listener badalias", "$listener$edit")
            at(listener, listener.length)
            withFocusedEditor {
                driver.withContext(EDT) { utility<Probe>().type(app, edit, replace = " badalias") }
                check(app.getDocument().getText() == malformed)
                awaitListeners(malformed, secondExpression = true)
                action("\$Undo")
                waitFor("Undo the second expression", operationTimeout, pollInterval) {
                    app.getDocument().getText() == source
                }
                awaitListeners(source)
            }

            at("@clik", 3)
            choose("ShowIntentionActions", "Change event to '@click'") {
                checkFiles(original + ("app.ts" to corrected))
            }
            awaitListeners(corrected)
            action("\$Undo")
            checkFiles(original)
            awaitListeners(source)
        }

    private fun awaitListeners(
        text: String,
        secondExpression: Boolean = false,
    ) {
        val alias = if (secondExpression) "badedited" else "badalias"
        val expected = if (secondExpression) listOf("@input", "@focus") else listOf("@focus")
        val handlerError = "You are setting up an event listener with a non-callable type"
        val binding = Regex(""" Attribute ([@?.]\S+) is not allowed here""")
        awaitHighlights("Native and LitLupe diagnostics with malformed bindings $expected") { snapshot ->
            val warnings = binding.findAll(snapshot).map { it.groupValues[1] }.toList()
            warnings.sorted() == expected.sorted() &&
                (expected + listOf("badattr", alias, "badsvg")).all { snapshot.nativeWarning(text, it) } &&
                snapshot.hasHighlights(text.ranges(alias), "Unknown attribute '$alias'") &&
                "Unknown attribute 'badsvg'" !in snapshot &&
                snapshot.hasHighlights(text.ranges("valeu"), "Unknown property 'valeu'") &&
                "is not assignable to 'boolean'" in snapshot &&
                snapshot.hasHighlights(text.ranges("blur"), handlerError, "ERROR") &&
                snapshot.hasHighlights(text.ranges("clik"), "Unknown event '")
        }
        for (control in listOf(alias, "badsvg")) {
            val language =
                driver.withReadAction(EDT) { utility<DiagnosticProbe>().injection(app, text.indexOf(control)) }
            check(language == "HTML") { "Expected injected HTML at $control, got $language" }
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
            val comment = "// Keep this unsaved edit"
            val pending = documented + ("panel.ts" to "$comment\n${original.getValue("panel.ts")}")
            val both =
                documented + (
                    "panel.ts" to
                        """
                        $comment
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
                unsaved: Path? = null,
            ) {
                at(token, 3)
                choose("ShowIntentionActions", title, unsaved = unsaved) {
                    verify(after)
                }
                confirmHistory("Undo", before)
                confirmHistory("Redo", after)
            }

            verify(original)
            applyFix(".numItems", "Add getter and setter 'numItems: number' to SaveButton", original, implemented)
            confirmHistory("Undo", original)
            applyFix(".numItems", "Document property 'numItems: number' on SaveButton", original, documented)

            val panel = driver.openEditor("panel.ts")
            withFocusedEditor(panel) {
                driver.withContext(EDT) { panel.getCaretModel().moveToOffset(0) }
                driver.invokeAction("EditorEnter", component = editorComponent(panel))
                waitFor("Blank line above imports", operationTimeout, pollInterval) {
                    panel.getDocument().getText().startsWith("\n")
                }
                driver.withContext(EDT) {
                    panel.getCaretModel().moveToOffset(0)
                    utility<Probe>().type(panel, comment)
                }
                // Keep the Mac display reserved through acceptance so focus loss cannot save the target.
                app = timed("Reopen editor") { driver.openEditor("app.ts") }
                val path = src / "panel.ts"
                check(panel.getDocument().getText() == pending.getValue("panel.ts"))
                check(path.readText() == original.getValue("panel.ts"))
                applyFix("?is-ready", "Add reactive property 'isReady: boolean' to InfoPanel", pending, both, path)
            }
        }
}
