package io.github.litlupe

import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Editor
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
            val targets =
                listOf(
                    "</save-button" to 5,
                    "<save-button" to 5,
                    "\${before}<save-button" to "\${before}".length + 5,
                    ".busy=\${true}></save-button>" to ".busy=\${true}>".length + 5,
                )
            for ((tag, inside) in targets) {
                println("Project rename from $tag")
                at(tag, inside)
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
            verifyQuickDocumentation()
            verifyDeclarations()
            verifyNativeRenameInsideInterpolation()
        }

    private fun verifyQuickDocumentation() {
        val cases =
            listOf(
                Triple(
                    "<save-button",
                    listOf("<save-button>", "A button for saving changes."),
                    "Block repeated saves.",
                ),
                Triple(".busy", listOf("Block repeated saves."), "A button for saving changes."),
            )
        for ((token, expected, excluded) in cases) {
            at(token, 3)
            withFocusedEditor {
                action("QuickJavaDoc")
                timed("Quick Documentation wait") {
                    waitFor("Quick Documentation for $token", operationTimeout, pollInterval) {
                        val content = driver.withContext(EDT) { utility<DiagnosticProbe>().documentation() }
                        content != null && expected.all { it in content } && excluded !in content
                    }
                }
                actions.appendText("Verified Quick Documentation for $token\n")
                driver.withContext(EDT) { utility<DiagnosticProbe>().closeDocumentation() }
                waitFor("Quick Documentation closed", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<DiagnosticProbe>().documentation() == null }
                }
            }
        }
    }

    private fun verifyDeclarations() {
        val manager = driver.service<FileEditorManager>(driver.singleProject())
        val button = original.getValue("button.ts")
        val after = "\${before}"
        val closeAfter = ".busy=\${true}></save-button>"
        val targets =
            listOf(
                Triple("<save-button", 3, "SaveButton"),
                Triple("</save-button", 3, "SaveButton"),
                Triple(".busy", 3, "busy"),
                Triple("$after<save-button", after.length + 3, "SaveButton"),
                Triple(closeAfter, ".busy=\${true}>".length + 3, "SaveButton"),
            )
        for ((token, inside, declaration) in targets) {
            println("Go to Declaration from $token")
            at(token, inside)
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
        val appSource = original.getValue("app.ts")
        val beforeOffset = appSource.indexOf("before = 'prefix'")
        check(beforeOffset >= 0)
        at(after, 3)
        action("GotoDeclaration")
        waitFor("app.ts at before ($beforeOffset)", operationTimeout, pollInterval) {
            driver.withContext(EDT) {
                val target = manager.getSelectedTextEditor() ?: return@withContext false
                Path.of(target.getVirtualFile().getPath()) == src / "app.ts" &&
                    target.getCaretModel().getOffset() == beforeOffset
            }
        }
    }

    private fun verifyNativeRenameInsideInterpolation() {
        val source = original.getValue("app.ts")
        val renamed = source.replace("const before", "const prefixText").replace("\${before}", "\${prefixText}")
        at("\${before}", 3)
        withFocusedEditor {
            driver.invokeAction("RenameElement", now = false, component = editorComponent())
            timed("Native rename inside interpolation") {
                waitFor("native rename completed", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<RenameProbe>().completeNativeRename(app, "before", "prefixText") }
                }
            }
        }
        checkFiles(original + ("app.ts" to renamed))
        action("\$Undo")
        checkFiles(original)
    }
}

class CompletionTest : EditorTest(Fixture.COMPLETION) {
    @Test
    fun completeProperty() =
        scenario {
            val partial = original.getValue("app.ts")
            val afterBusy = partial.replace(".bu>", ".busy>")
            val typedEvent = afterBusy.replace("<button =\${handler}>", "<button @cl=\${handler}>")
            val afterEvent = afterBusy.replace("<button =\${handler}>", "<button @click=\${handler}>")
            val afterClosing = afterEvent.replace("</sa>", "</save-button>")

            // Deterministic resolved-row completion on a prewritten prefix.
            at(".bu></save-button>", 3)
            check(app.getDocument().getText() == partial)
            withFocusedEditor {
                chooseCompletion("busy", ".busy", waitResolved = true, invoke = true)
                checkFiles(original + ("app.ts" to afterBusy))
            }

            // Typing triggers auto-popup on '@' and accepts '@click' early while resolves may still be in flight.
            at("=\${handler}", 0)
            withFocusedEditor {
                driver.withContext(EDT) { utility<Probe>().type(app, "@") }
                // Typing again can cancel the pending auto-popup. Filter the actual lookup
                // once IDEA displays the event, without waiting for documentation to resolve.
                waitFor("automatic @click suggestion", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<CompletionProbe>().showsCompletion(app, "@click") }
                }
                driver.withContext(EDT) { utility<Probe>().type(app, "cl") }
                check(app.getDocument().getText() == typedEvent)
                chooseCompletion("click", "@click", waitResolved = false, invoke = false)
                waitFor("accepted @click completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == afterEvent
                }
                val expectedCaret = afterEvent.indexOf("@click=\${handler}") + "@click".length
                val actualCaret = driver.withContext(EDT) { app.getCaretModel().getOffset() }
                check(actualCaret == expectedCaret) { "Expected caret at $expectedCaret, got $actualCaret" }
                action("\$Undo")
                waitFor("Undo @click completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == typedEvent
                }
                action("\$Redo")
                waitFor("Redo @click completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == afterEvent
                }
            }

            // Closing-tag completion replaces the existing trailing '>' without duplicating brackets.
            at("</sa>", 4)
            withFocusedEditor {
                chooseCompletion("</save-button>", "</save-button>", waitResolved = true, invoke = true)
                waitFor("accepted </save-button> completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == afterClosing
                }
                val expectedTag = "<save-button .busy=\${true}></save-button>"
                val expectedCaret = afterClosing.indexOf(expectedTag) + expectedTag.length
                val actualCaret = driver.withContext(EDT) { app.getCaretModel().getOffset() }
                check(actualCaret == expectedCaret) { "Expected caret at $expectedCaret, got $actualCaret" }
                action("\$Undo")
                waitFor("Undo </save-button> completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == afterEvent
                }
                action("\$Redo")
                waitFor("Redo </save-button> completion", operationTimeout, pollInterval) {
                    app.getDocument().getText() == afterClosing
                }
                checkFiles(original + ("app.ts" to afterClosing))
            }
        }

    private fun chooseCompletion(
        name: String,
        label: String,
        waitResolved: Boolean,
        invoke: Boolean,
    ) {
        if (invoke) action("CodeCompletion")
        try {
            timed("Completion wait") {
                waitFor("$name completion (waitResolved=$waitResolved)", operationTimeout, pollInterval) {
                    driver.withContext(EDT) {
                        utility<CompletionProbe>().selectCompletion(app, name, label, waitResolved)
                    }
                }
            }
        } finally {
            val entries = driver.withContext(EDT) { utility<CompletionProbe>().completions(app) }
            actions.appendText("Completion lookup ($name, waitResolved=$waitResolved):\n$entries\n")
        }
        action("EditorChooseLookupItem")
    }
}

class QuickFixTest : EditorTest(Fixture.QUICK_FIX) {
    @Test
    fun correctBindingsAndTag() =
        scenario {
            val source = original.getValue("app.ts")
            val field = source.replaceFirst("<input disabld=\${false} badattr>", "<input ?disabled=\${false} badattr>")
            val pair = "<save-buton .busy=\${true}></save-buton>"
            val correctedPair = "<save-button .busy=\${true}></save-button>"
            val fixed = field.replaceFirst(pair, correctedPair)

            fun verify(text: String) {
                checkFiles(original + ("app.ts" to text))
                val hasDisabld = "disabld" in text
                awaitDiagnostics {
                    it.hasHighlights(
                        text.ranges("unknown-attr") + text.ranges("badattr") + text.ranges("disabld"),
                        "Unknown attribute '",
                    ) &&
                        it.hasHighlights(text.ranges("save-buton", "<"), "Unknown tag <") &&
                        it.nativeWarning(text, "badattr") &&
                        (if (hasDisabld) it.nativeWarning(text, "disabld") else it.noNativeWarning(text, "disabld")) &&
                        it.noNativeWarning(text, "?disabled")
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
    private val nestedKey = "nested/src/widget.ts"

    @Test
    fun declareAcrossFiles() =
        scenario {
            val button = original.getValue("button.ts")
            val implemented = original + ("button.ts" to button.replaceFirst("{", "{\n${accessors("numItems")}\n"))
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

            verifyDeclaration(original)
            applyFix(".numItems", "Add getter and setter 'numItems: number' to SaveButton", original, implemented)
            confirmHistory("Undo", original)
            applyFix(".numItems", "Document property 'numItems: number' on SaveButton", original, documented)
            declareUnsavedPanel(comment, pending, both)
            declareAcrossNestedServer(both)
        }

    private fun accessors(name: String) =
        listOf(
            "\t#$name: number | undefined;",
            "",
            "\tget $name() {",
            "\t\treturn this.#$name;",
            "\t}",
            "",
            "\tset $name(value: number | undefined) {",
            "\t\tthis.#$name = value;",
            "\t}",
        ).joinToString("\n")

    private fun verifyDeclaration(files: Map<String, String>) {
        checkFiles(files)
        awaitDiagnostics { messages ->
            ("Unknown property 'numitems'" in messages) == (files == original) &&
                ("Unknown attribute 'is-ready'" in messages) == ("accessor isReady" !in files.getValue("panel.ts")) &&
                ("Unknown property 'nestedcount'" in messages) == ("#nestedCount" !in files.getValue(nestedKey)) &&
                ("Unknown property 'nestedready'" in messages) == ("nestedReady" !in files.getValue(nestedKey))
        }
    }

    private fun confirmHistory(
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
        verifyDeclaration(expected)
    }

    private fun applyFix(
        token: String,
        title: String,
        before: Map<String, String>,
        after: Map<String, String>,
        unsaved: Path? = null,
    ) {
        at(token, 3)
        choose("ShowIntentionActions", title, unsaved = unsaved) {
            verifyDeclaration(after)
        }
        confirmHistory("Undo", before)
        confirmHistory("Redo", after)
    }

    private fun declareUnsavedPanel(
        comment: String,
        pending: Map<String, String>,
        both: Map<String, String>,
    ) {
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

    private fun declareAcrossNestedServer(base: Map<String, String>) {
        val nestedComment = "// Keep nested unsaved edit"
        val nestedSaved =
            base + (nestedKey to "$nestedComment\n${original.getValue(nestedKey).replace("nestedOld", "nestedReady")}")
        val nestedImplemented =
            nestedSaved + (
                nestedKey to nestedSaved.getValue(nestedKey).replaceFirst("{", "{\n${accessors("nestedCount")}\n")
            )
        val nestedProject = project / "nested"
        val widget = driver.openEditor(nestedKey)
        timed("Backend wait") { driver.awaitBackend(widget, nestedProject) }
        session.processes.verify(nestedProject)
        withFocusedEditor(widget) {
            driver.withContext(EDT) { widget.getCaretModel().moveToOffset(0) }
            driver.invokeAction("EditorEnter", component = editorComponent(widget))
            waitFor("Blank line above nested class", operationTimeout, pollInterval) {
                widget.getDocument().getText().startsWith("\n")
            }
            driver.withContext(EDT) {
                widget.getCaretModel().moveToOffset(0)
                utility<Probe>().type(widget, nestedComment)
                val propOffset = widget.getDocument().getText().indexOf("nestedOld")
                check(propOffset >= 0)
                widget.getCaretModel().moveToOffset(propOffset)
                utility<Probe>().type(widget, "nestedReady", replace = "nestedOld")
            }
            app = timed("Reopen editor") { driver.openEditor("app.ts") }
            verifyCrossServerRefusals(widget, nestedSaved.getValue(nestedKey))
        }
        // Saving lets the parent server see the updated nested file so the fix and rename succeed cleanly.
        verifyDeclaration(nestedSaved)
        applyFix(
            ".nestedCount",
            "Add getter and setter 'nestedCount: number' to NestedWidget",
            nestedSaved,
            nestedImplemented,
        )
        val nestedRenamed =
            nestedImplemented +
                ("app.ts" to nestedImplemented.getValue("app.ts").replace("nested-widget", "nested-renamed")) +
                (nestedKey to nestedImplemented.getValue(nestedKey).replace("nested-widget", "nested-renamed"))
        at("<nested-widget", 5)
        choose("RenameElement", "Rename Lit element across project") {
            confirmNestedRename("nested-renamed")
            verifyDeclaration(nestedRenamed)
        }
        action("\$Undo")
        verifyDeclaration(nestedImplemented)
    }

    private fun confirmNestedRename(name: String) {
        val title = "Rename Lit element across project"
        timed("Confirm rename to $name") {
            driver.ui.dialog(title = title) {
                val input = textField()
                check(input.text == "nested-widget")
                input.text = name
                driver.withContext(EDT) { utility<Probe>().confirm(input.component) }
            }
        }
    }

    private fun verifyCrossServerRefusals(
        widget: Editor,
        unsavedWidget: String,
    ) {
        val nestedPath = project.fixtureSource(nestedKey)
        check(widget.getDocument().getText() == unsavedWidget)
        check(nestedPath.readText() == original.getValue(nestedKey))
        awaitDiagnostics { "Unknown property 'nestedready'" in it }

        fun history() = driver.withContext(EDT) { utility<RenameProbe>().history(app) }
        val beforeHistory = history()
        at(".nestedCount", 3)
        val items = popup("ShowIntentionActions", "Change property to '.nestedCounts'")
        val crossServerFixes =
            listOf(
                "Add getter and setter 'nestedCount: number' to NestedWidget",
                "Document property 'nestedCount: number' on NestedWidget",
            )
        for (fix in crossServerFixes) {
            check(items.none { it.equals(fix, ignoreCase = true) }) { "Stale cross-server fix $fix in $items" }
        }
        check(history() == beforeHistory)
        check(widget.getDocument().getText() == unsavedWidget)
        check(nestedPath.readText() == original.getValue(nestedKey))

        val renameTitle = "Rename Lit element across project"
        at("<nested-widget", 5)
        choose("RenameElement", renameTitle, unsaved = nestedPath) {
            confirmNestedRename("nested-renamed")
            val message = "Could not safely rename <nested-widget>. Check the project and try again."
            waitFor(message, operationTimeout, pollInterval) {
                driver.withContext(EDT) { utility<RenameProbe>().dismissError(renameTitle, message) }
            }
        }
        check(history() == beforeHistory)
        check(widget.getDocument().getText() == unsavedWidget)
        check(nestedPath.readText() == original.getValue(nestedKey))
    }
}
