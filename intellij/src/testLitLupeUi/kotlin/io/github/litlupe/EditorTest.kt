package io.github.litlupe

import com.intellij.driver.client.Driver
import com.intellij.driver.client.Remote
import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Editor
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.Project
import com.intellij.driver.sdk.areIndicatorsVisible
import com.intellij.driver.sdk.invokeAction
import com.intellij.driver.sdk.isCodeAnalysisFinished
import com.intellij.driver.sdk.openFile
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.ui.remote.Component
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.extension.ExtendWith
import java.nio.file.Path
import java.util.UUID
import kotlin.io.path.appendText
import kotlin.io.path.copyTo
import kotlin.io.path.createDirectories
import kotlin.io.path.div
import kotlin.io.path.pathString
import kotlin.io.path.relativeTo
import kotlin.io.path.writeText
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface DiagnosticProbe {
    fun diagnostics(editor: Editor): String

    fun injection(
        editor: Editor,
        offset: Int,
    ): String

    fun showsTooltip(message: String): Boolean

    fun documentation(): String?

    fun closeDocumentation(): Boolean
}

@Remote("io.github.litlupe.NotificationProbe", plugin = "io.github.litlupe.uiProbe")
interface NotificationProbe {
    fun snapshot(project: Project): String

    fun invokeAction(
        project: Project,
        contentSubstring: String,
        actionText: String,
    ): Boolean
}

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface ProjectProbe {
    fun closeEditorsAndStopServers(project: Project)

    fun hasStatus(
        project: Project,
        config: String,
    ): Boolean

    fun ownerRoot(
        project: Project,
        path: String,
    ): String

    fun writeFile(
        path: String,
        content: String,
    )
}

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface Probe {
    fun backend(
        editor: Editor,
        config: String,
        expectedOwnerRoot: String,
    ): String?

    fun content(editor: Editor): Component?

    fun documentText(path: String): String?

    fun popup(
        label: String,
        accept: Boolean,
        unsaved: String,
    ): String?

    fun type(
        editor: Editor,
        text: String,
        replace: String = "",
    )

    fun saveDocuments()

    fun closeProject(project: Project)

    fun confirm(field: Component)

    fun focus(component: Component): Boolean
}

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface CompletionProbe {
    fun completions(editor: Editor): String

    fun showsCompletion(
        editor: Editor,
        label: String,
    ): Boolean

    fun selectCompletion(
        editor: Editor,
        name: String,
        label: String = "",
        waitResolved: Boolean = true,
    ): Boolean
}

@Remote("io.github.litlupe.EditorProbe", plugin = "io.github.litlupe.uiProbe")
interface RenameProbe {
    fun history(editor: Editor): String

    fun writable(
        path: String,
        writable: Boolean,
    )

    fun cancelReadOnly(): Boolean

    fun dismissError(
        title: String,
        message: String,
    ): Boolean

    fun completeNativeRename(
        editor: Editor,
        oldName: String,
        newName: String,
    ): Boolean
}

val operationTimeout = 30.seconds
val pollInterval = 50.milliseconds

@ExtendWith(IdeExtension::class)
sealed class EditorTest(
    private val input: Fixture,
) {
    internal lateinit var session: IdeSession
    protected lateinit var driver: Driver
    protected lateinit var app: Editor
    protected val original get() = session.fixtures.original.getValue(input)
    protected val project get() = session.root / input.path
    protected val src get() = project / "src"
    private val expected get() = session.fixtures[input]
    private val report =
        Path
            .of(
                "build/ide-e2e-results/${javaClass.simpleName}-${UUID.randomUUID()}",
            ).createDirectories()
    protected val actions = report / "actions.txt"

    protected fun scenario(
        expectation: ServerExpectation = ServerExpectation.TYPESCRIPT71,
        awaitInitialBackend: Boolean = true,
        test: () -> Unit,
    ) {
        actions.writeText("${javaClass.simpleName} using $pluginArchive\n")
        (session.root.parent / "versions.txt").copyTo(report / "versions.txt")
        session.runScenario(project, report, expectation) { processes ->
            driver = this
            timed("Scenario") {
                session.fixtures.scenario(input, report, saveOnFailure = driver::saveDocuments) {
                    check(Path.of(singleProject().getBasePath()).toRealPath() == session.root)
                    // IDEA caps the project at ten LSP clients. Only the ordered startup cases share editors.
                    if (input !in listOf(Fixture.STARTUP, Fixture.SETTINGS, Fixture.BROKEN_PIN) &&
                        processes.running().isNotEmpty()
                    ) {
                        processes.capture()
                        withContext(EDT) { utility<ProjectProbe>().closeEditorsAndStopServers(singleProject()) }
                        processes.awaitExit()
                    }
                    if (awaitInitialBackend) {
                        app = timed("Open editor") { openEditor("app.ts", 1.minutes) }
                        timed("Backend wait") { awaitBackend(app, project) }
                        println("LitLupe reports TypeScript 7.1 at $project")
                        actions.appendText("LitLupe reports TypeScript 7.1 at $project\n")
                        // A TS file can schedule a second indexing pass for node_modules.
                        app = timed("Recheck editor") { openEditor("app.ts", 5.minutes) }
                        check(app.getDocument().getText() == original.getValue("app.ts")) {
                            "Stale editor for $project"
                        }
                        processes.verify(project, expectation)
                        if (input != Fixture.COMPLETION) awaitDiagnostics()
                    }
                    test()
                }
            }
        }
    }

    protected fun Driver.openEditor(
        name: String,
        timeout: Duration = operationTimeout,
        target: Fixture = input,
    ): Editor {
        val ideaProject = singleProject()
        val manager = service<FileEditorManager>(ideaProject)
        val path = (session.root / target.path).fixtureSource(name)
        val relative = path.relativeTo(session.root).pathString
        // The Trial tab can take selection even after activation. Driver's default openFile
        // waits for analysis while the editor is hidden, so poll selection and analysis together.
        val editor =
            waitFor(
                "$path selected and analyzed",
                timeout,
                pollInterval,
                getter = {
                    val selected = withContext(EDT) { manager.getSelectedTextEditor() }
                    if (selected == null || Path.of(selected.getVirtualFile().getPath()) != path) {
                        openFile(relative, waitForCodeAnalysis = false)
                        null
                    } else {
                        selected.takeIf {
                            !areIndicatorsVisible(ideaProject) &&
                                isCodeAnalysisFinished(ideaProject, it.getVirtualFile()) &&
                                withContext(EDT) { utility<Probe>().content(it) != null }
                        }
                    }
                },
                checker = { it != null },
            )
        return checkNotNull(editor)
    }

    protected fun editorComponent(editor: Editor = app) =
        driver.withContext(EDT) {
            checkNotNull(utility<Probe>().content(editor)) { "Expected a visible, selected editor in $src" }
        }

    protected fun action(
        id: String,
        editor: Editor = app,
    ) {
        timed("Invoke $id") { driver.invokeAction(id, component = editorComponent(editor)) }
        actions.appendText("$id\n")
    }

    protected fun at(
        token: String,
        inside: Int,
        editor: Editor = app,
    ) {
        val offset = editor.getDocument().getText().indexOf(token)
        check(offset >= 0) { "Missing $token" }
        driver.withContext(EDT) { editor.getCaretModel().moveToOffset(offset + inside) }
        actions.appendText("Caret at $token + $inside\n")
    }

    private var displayReserved = false

    protected fun <T> withFocusedEditor(
        editor: Editor = app,
        block: () -> T,
    ) = (if (displayReserved) null else reserveDisplay()).use { lock ->
        val component = editorComponent(editor)
        timed("Focus editor") {
            waitFor("editor has focus", operationTimeout, pollInterval) {
                driver.withContext(EDT) { utility<Probe>().focus(component) }
            }
        }
        if (lock != null) displayReserved = true
        try {
            block()
        } finally {
            if (lock != null) displayReserved = false
        }
    }

    protected fun choose(
        actionId: String,
        label: String,
        alongside: String? = null,
        unsaved: Path? = null,
        awaitResult: () -> Unit,
    ) {
        val items = popup(actionId, label, unsaved, awaitResult)
        if (alongside != null) {
            check(items.count { it.equals(alongside, ignoreCase = true) } == 1) { "Expected $alongside in $items" }
        }
    }

    protected fun popup(
        actionId: String,
        label: String,
        unsaved: Path? = null,
        awaitResult: (() -> Unit)? = null,
        editor: Editor = app,
    ) = withFocusedEditor(editor) {
        val accept = awaitResult != null
        action(actionId, editor)
        val items =
            timed("Popup $actionId") {
                waitFor(
                    "popup option $label",
                    operationTimeout,
                    pollInterval,
                    getter = {
                        driver.withContext(EDT) {
                            utility<Probe>().popup(label, accept, unsaved?.toString().orEmpty())
                        }
                    },
                    checker = { it != null },
                )
            }
        actions.appendText("Popup $label (accept=$accept):\n$items\n")
        // Keep focus until the deferred popup action lands, including modal rename.
        awaitResult?.invoke()
        checkNotNull(items).lines()
    }

    protected fun awaitDiagnostics(
        editor: Editor = app,
        text: String = expected.getValue("app.ts"),
        additional: (String) -> Boolean = { true },
    ) {
        val typo = ".busi=" in text
        val start = text.indexOf(if (typo) ".busi=" else ".busy=") + 1
        check(start > 0) { "Missing property binding in $text" }
        val property = "$start..${start + 4} Unknown property "
        val error = text.indexOf("typeError")
        awaitHighlights("LitLupe diagnostics at $start (typo present = $typo)", editor) { snapshot ->
            val lines = snapshot.lines()
            "Unknown attribute 'unknown-attr'" in snapshot &&
                additional(snapshot) &&
                (error < 0 || lines.any { it.startsWith("$error..${error + 9} TS2322") }) &&
                if (typo) {
                    lines.any { it.startsWith("$property'busi'") }
                } else {
                    lines.none { it.startsWith(property) || "Unknown property 'busi'" in it }
                }
        }
    }

    protected fun awaitHighlights(
        description: String,
        editor: Editor = app,
        accepts: (String) -> Boolean,
    ) {
        val messages =
            timed("Diagnostics") {
                waitFor(
                    description,
                    operationTimeout,
                    pollInterval,
                    getter = { driver.withReadAction(EDT) { utility<DiagnosticProbe>().diagnostics(editor) } },
                    checker = accepts,
                )
            }
        println("Verified diagnostics: $messages")
        actions.appendText("Verified diagnostics:\n$messages\n")
    }

    protected fun checkFiles(
        expected: Map<String, String>,
        allBuffers: Boolean = false,
        target: Fixture = input,
        editor: Editor = app,
    ) = timed("Save and verify") {
        val targetProject = session.root / target.path
        val changed = session.fixtures.expect(target, expected)
        waitFor(
            "app.ts editor contents",
            operationTimeout,
            pollInterval,
            getter = { editor.getDocument().getText() },
            checker = { it == expected.getValue("app.ts") },
        )
        // Cross-file fixes and their Undo/Redo leave app.ts untouched.
        val targets = if (allBuffers) expected.keys else changed
        for (name in targets - "app.ts") {
            waitFor(
                "$name document contents",
                operationTimeout,
                pollInterval,
                getter = {
                    driver.withReadAction(EDT) {
                        utility<Probe>().documentText(targetProject.fixtureSource(name).toString())
                    }
                },
                checker = { it == expected.getValue(name) },
            )
        }
        driver.saveDocuments()
        actions.appendText("Save documents\n")
        waitFor(
            "saved source tree",
            operationTimeout,
            pollInterval,
            getter = { savedSources(targetProject, target.subproject) },
            checker = { it == expected },
        )
        session.fixtures.verify(report, justSaved = target)
        // Let highlighting and XML intentions see each document version before Undo or Redo.
        val file = editor.getVirtualFile()
        waitFor("analysis of saved app.ts", operationTimeout, pollInterval) {
            driver.isCodeAnalysisFinished(file = file)
        }
    }
}

internal fun Path.fixtureSource(name: String): Path =
    if (name.startsWith("nested/") || name.startsWith("explicit/")) this / name else this / "src" / name

// SaveAll also schedules a settings save that can be cancelled by IDE shutdown.
private fun Driver.saveDocuments() = withContext(EDT) { utility<Probe>().saveDocuments() }

internal fun Driver.awaitBackend(
    app: Editor,
    project: Path,
    expected: String = "typescript71",
    ownerRoot: Path = project,
) {
    waitFor(
        "LitLupe $expected project at $project",
        1.minutes,
        pollInterval,
        getter = {
            withReadAction(EDT) {
                utility<Probe>().backend(app, (project / "tsconfig.json").toString(), ownerRoot.toString())
            }
        },
        checker = { it == expected },
    )
}
