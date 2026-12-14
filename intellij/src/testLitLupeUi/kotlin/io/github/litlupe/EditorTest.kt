package io.github.litlupe

import com.intellij.driver.client.Driver
import com.intellij.driver.client.Remote
import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Editor
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.invokeAction
import com.intellij.driver.sdk.isCodeAnalysisFinished
import com.intellij.driver.sdk.openFile
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.ui.components.common.editor
import com.intellij.driver.sdk.ui.remote.Component
import com.intellij.driver.sdk.ui.ui
import com.intellij.driver.sdk.waitFor
import com.intellij.driver.sdk.waitForCodeAnalysis
import com.intellij.driver.sdk.waitForIndicators
import org.junit.jupiter.api.io.TempDir
import java.io.UncheckedIOException
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.util.UUID
import kotlin.io.path.*
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface Probe {
    fun backend(editor: Editor, config: String): String?
    fun diagnostics(editor: Editor): String
    fun choose(label: String): String?
    fun saveDocuments()
    fun confirm(field: Component)
    fun focus(component: Component): Boolean
    fun completions(editor: Editor): String
    fun selectCompletion(editor: Editor, name: String): Boolean
}

val operationTimeout = 30.seconds

fun sources(dir: Path) = Files.walk(dir).use { paths ->
    paths.filter { !it.isDirectory() }.toList().associate { it.relativeTo(dir).pathString to Files.readString(it) }
}

// IDEA can remove a safe-write backup during either Files.walk or readString.
// Retry the whole snapshot. A backup that stays on disk must still fail equality.
private fun savedSources(dir: Path) = try {
    sources(dir)
} catch (_: NoSuchFileException) {
    null
} catch (e: UncheckedIOException) {
    if (e.cause is NoSuchFileException) null else throw e
}

enum class Fixture {
    STANDARD, TYPO, COMPLETION, EVENTS, DECLARATION;

    fun prepare(file: Path) {
        val text = file.readText()
        val binding = ".busy=\${true} unknown-attr"
        check(binding in text) { "Missing $binding in $file" }
        when (this) {
            STANDARD -> return
            TYPO -> file.writeText(text.replaceFirst(".busy=", ".busi=") + "const typeError: string = 42;\n")
            // Start with the prefix in the document so auto-popup cannot race explicit completion.
            COMPLETION -> file.writeText(text.replaceFirst(binding, ".bu"))
            EVENTS -> file.appendText($$"""
                const handler = () => {};
                const events = html`<input @change=${(e: Event) => {}} badattr />
                    <button @clik=${handler} @input=${handler}${handler} @blur=${42}></button>`;
            """.trimIndent() + "\n")
            DECLARATION -> {
                file.resolveSibling("panel.ts").writeText("""
                    import { LitElement } from 'lit';
                    import { customElement } from 'lit/decorators.js';

                    @customElement('info-panel')
                    export class InfoPanel extends LitElement {}
                """.trimIndent() + "\n")
                file.writeText("import './panel.js';\n" +
                    text.replaceFirst(binding, "$binding .numItems=\${42}") +
                    "const panel = html`<info-panel ?is-ready=\${true}></info-panel>`;\n")
            }
        }
    }
}

abstract class EditorTest {
    @TempDir lateinit var root: Path
    protected lateinit var driver: Driver
    protected lateinit var app: Editor
    protected lateinit var original: Map<String, String>
    protected val src get() = root.toRealPath() / "project/src"
    private lateinit var expected: Map<String, String>
    private val report = Path.of("build/ide-e2e-results/${javaClass.simpleName}-${UUID.randomUUID()}").createDirectories()
    protected val actions = report / "actions.txt"

    protected fun scenario(input: Fixture = Fixture.STANDARD, test: () -> Unit) {
        val project = root.toRealPath() / "project"
        val fixture = Path.of(System.getProperty("litlupe.fixture"))
        check(ProcessBuilder("cp", "-R", fixture.toString(), project.toString())
            .inheritIO().start().waitFor() == 0)
        input.prepare(src / "app.ts")
        original = sources(src)
        expected = original
        actions.writeText("${javaClass.simpleName} using ${System.getProperty("path.to.build.plugin")}\n")
        (fixture.parent / "versions.txt").copyTo(report / "versions.txt")
        try {
            runIde(project, report) { processes ->
                driver = this
                check(Path.of(singleProject().getBasePath()).toRealPath() == project)
                app = awaitAppEditor(1.minutes)
                waitFor("LitLupe TypeScript 7.1 project at $project", 1.minutes,
                    getter = { withReadAction(EDT) { utility<Probe>().backend(app, (project / "tsconfig.json").toString()) } },
                    checker = { it == "typescript71" })
                println("LitLupe reports TypeScript 7.1 at $project")
                actions.appendText("LitLupe reports TypeScript 7.1 at $project\n")
                // Opening a TS file can schedule a second indexing pass for node_modules.
                waitForIndicators(5.minutes)
                app = awaitAppEditor(operationTimeout)
                processes.verify()
                if (input != Fixture.COMPLETION) awaitDiagnostics()
                test()
            }
        } catch (failure: Throwable) {
            runCatching { writeDiff() }.onFailure(failure::addSuppressed)
            throw failure
        }
    }

    private fun Driver.awaitAppEditor(timeout: Duration): Editor {
        val manager = service<FileEditorManager>(singleProject())
        val path = src / "app.ts"
        // The Trial tab can take selection even after activation. Driver's default openFile
        // waits for analysis while the editor is hidden, so poll selection and analysis together.
        val editor = waitFor("$path selected and analyzed", timeout, 200.milliseconds,
            getter = {
                val selected = withContext(EDT) { manager.getSelectedTextEditor() }
                if (selected == null || Path.of(selected.getVirtualFile().getPath()) != path) {
                    openFile("src/app.ts", waitForCodeAnalysis = false)
                    null
                } else selected.takeIf { isCodeAnalysisFinished(file = it.getVirtualFile()) && ui.editor().present() }
            },
            checker = { it != null })
        return checkNotNull(editor)
    }

    private fun writeDiff() {
        val dir = report / "expected"
        expected.forEach { (name, text) ->
            val file = dir / name
            file.parent.createDirectories()
            file.writeText(text)
        }
        val diff = ProcessBuilder("diff", "-ru", dir.toString(), src.toString())
            .redirectErrorStream(true).redirectOutput((report / "sources.diff").toFile())
        check(diff.start().waitFor() in 0..1) { "Could not compare $dir with $src" }
    }

    protected fun action(id: String) {
        driver.invokeAction(id, component = driver.ui.editor().component)
        actions.appendText("$id\n")
    }

    protected fun at(token: String, inside: Int) {
        val offset = app.getDocument().getText().indexOf(token)
        check(offset >= 0) { "Missing $token" }
        driver.withContext(EDT) { app.getCaretModel().moveToOffset(offset + inside) }
        actions.appendText("Caret at $token + $inside\n")
    }

    protected fun withFocusedEditor(block: () -> Unit) = reserveDisplay().use {
        val component = driver.ui.editor().component
        waitFor("app.ts has focus", operationTimeout, 200.milliseconds) {
            driver.withContext(EDT) { utility<Probe>().focus(component) }
        }
        block()
    }

    protected fun choose(actionId: String, label: String) = withFocusedEditor {
        action(actionId)
        val items = waitFor("popup option $label", operationTimeout, 200.milliseconds,
            getter = { driver.withContext(EDT) { utility<Probe>().choose(label) } },
            checker = { it != null })
        actions.appendText("Choosing $label from $items\n")
        println("Choosing $label")
    }

    protected fun awaitDiagnostics(additional: (String) -> Boolean = { true }) {
        val text = expected.getValue("app.ts")
        val typo = ".busi=" in text
        val start = text.indexOf(if (typo) ".busi=" else ".busy=") + 1
        check(start > 0) { "Missing property binding in $text" }
        val property = "$start..${start + 4} Unknown property "
        val error = text.indexOf("typeError")
        awaitHighlights("LitLupe diagnostics at $start (typo present = $typo)") { snapshot ->
            val lines = snapshot.lines()
            "Unknown attribute 'unknown-attr'" in snapshot &&
                additional(snapshot) &&
                (error < 0 || lines.any { it.startsWith("$error..${error + 9} TS2322") }) &&
                if (typo) lines.any { it.startsWith("${property}'busi'") }
                else lines.none { it.startsWith(property) || "Unknown property 'busi'" in it }
        }
    }

    protected fun awaitHighlights(description: String, accepts: (String) -> Boolean) {
        val messages = waitFor(description, operationTimeout,
            getter = { driver.withReadAction(EDT) { utility<Probe>().diagnostics(app) } },
            checker = accepts)
        println("Verified diagnostics: $messages")
        actions.appendText("Verified diagnostics:\n$messages\n")
    }

    protected fun checkFiles(expected: Map<String, String>) {
        this.expected = expected
        waitFor("app.ts editor contents", operationTimeout, 200.milliseconds,
            getter = { app.getDocument().getText() }, checker = { it == expected.getValue("app.ts") })
        // SaveAll also schedules a settings save that can be cancelled by IDE shutdown.
        driver.withContext(EDT) { utility<Probe>().saveDocuments() }
        actions.appendText("Save documents\n")
        waitFor("saved source tree", operationTimeout, 200.milliseconds,
            getter = { savedSources(src) }, checker = { it == expected })
        // Let highlighting and XML intentions see each document version before Undo or Redo.
        driver.waitForCodeAnalysis(file = app.getVirtualFile(), timeout = operationTimeout)
    }
}
