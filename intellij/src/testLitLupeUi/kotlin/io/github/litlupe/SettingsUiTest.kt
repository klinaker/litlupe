package io.github.litlupe

import com.intellij.driver.client.Remote
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Editor
import com.intellij.driver.sdk.Project
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import kotlin.io.path.appendText
import kotlin.time.Duration.Companion.minutes

@Remote("io.github.litlupe.SettingsProbe", plugin = "io.github.litlupe.uiProbe")
interface SettingsProbe {
    fun open(project: Project)

    fun change(
        roots: String,
        action: String,
    ): Boolean

    fun verifyAndOpenConfig(
        expectedStatuses: String,
        configToOpen: String,
    ): Boolean

    fun applyReset(): Boolean

    fun closed(): Boolean

    fun clients(project: Project): String

    fun checkRestored(project: Project)
}

private data class EventCase(
    val fixture: Fixture,
    val typo: String,
    val nativeAttr: String,
    val fixTitle: String,
    val fixedEvent: String,
)

// Exercise project-wide restarts while only startup and this fixture can have open files.
@Order(2)
class SettingsUiTest : EditorTest(Fixture.SETTINGS) {
    private lateinit var rootApp: Editor
    private val settingsCase =
        EventCase(Fixture.SETTINGS, "clik", "badattr", "Change event to '@click'", "@click=")
    private val startupCase =
        EventCase(Fixture.STARTUP, "inpt", "badroot", "Change event to '@input'", "@input=")

    @Test
    fun overridesAndRecovery() =
        scenario {
            val processes = session.processes
            rootApp = timed("Open editor") { driver.openEditor("app.ts", 1.minutes, Fixture.STARTUP) }
            timed("Backend wait") { driver.awaitBackend(rootApp, session.root) }
            processes.verify(session.root)
            app = timed("Reopen editor") { driver.openEditor("app.ts") }

            val scripts = listOf(processes.script(session.root), processes.script(project)).sorted()
            check(scripts.size == 2 && scripts.distinct() == scripts) { "Expected two distinct scripts: $scripts" }
            awaitClients(scripts)
            val originalServers = processes.running()
            verifyBoth("WARNING")
            val cleanup =
                AutoCloseable { driver.withContext(EDT) { utility<SettingsProbe>().checkRestored(singleProject()) } }
            cleanup.use {
                for ((change, severity) in listOf(
                    "error" to "ERROR",
                    "off" to null,
                    "Reset all overrides" to "WARNING",
                )) {
                    settings(change)
                    verifyBoth(severity, applyFix = change == "Reset all overrides")
                    check(processes.running() == originalServers) { "Rule change restarted a server" }
                }
                processes.capture()
                settings("Restart")
                processes.awaitExit()
                recovered(scripts)

                processes.capture()
                settings("Disable")
                processes.awaitExit()
                awaitClients(emptyList())
                verifyBoth(null, enabled = false)

                settings("Enable")
                recovered(scripts)
            }
        }

    private fun settings(change: String) =
        withFocusedEditor {
            val roots = listOf(session.root, project).joinToString("\n")
            actions.appendText("LitLupe Settings: $change\n")
            timed("Settings $change") {
                driver.withContext(EDT) { utility<SettingsProbe>().open(singleProject()) }
                waitFor("LitLupe Settings $change", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<SettingsProbe>().change(roots, change) }
                }
                if (change == "Reset all overrides") {
                    waitFor("Apply reset", operationTimeout, pollInterval) {
                        driver.withContext(EDT) { utility<SettingsProbe>().applyReset() }
                    }
                }
                waitFor("Settings closed", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<SettingsProbe>().closed() }
                }
            }
        }

    private fun awaitClients(scripts: List<String>) {
        val expected = scripts.joinToString("\n")
        waitFor("LitLupe clients and servers for $scripts", operationTimeout, pollInterval) {
            val clients = driver.withContext(EDT) { utility<SettingsProbe>().clients(singleProject()) }
            val actual =
                session.processes
                    .running()
                    .values
                    .sorted()
            clients == expected && actual == scripts
        }
    }

    private fun recovered(scripts: List<String>) {
        driver.awaitBackend(app, project)
        driver.awaitBackend(rootApp, session.root)
        awaitClients(scripts)
        session.processes.verify(project)
        session.processes.verify(session.root)
        verifyBoth("WARNING", applyFix = true)
    }

    private fun verifyBoth(
        severity: String?,
        enabled: Boolean = true,
        applyFix: Boolean = false,
    ) {
        app = driver.openEditor("app.ts")
        verifyEditor(settingsCase, app, severity, enabled, applyFix)
        rootApp = driver.openEditor("app.ts", target = Fixture.STARTUP)
        verifyEditor(startupCase, rootApp, severity, enabled, applyFix)
        app = driver.openEditor("app.ts")
    }

    private fun verifyEditor(
        case: EventCase,
        editor: Editor,
        severity: String?,
        enabled: Boolean,
        applyFix: Boolean,
    ) {
        val files = session.fixtures.original.getValue(case.fixture)
        val text = files.getValue("app.ts")
        val typeError = text.ranges("typeError").single()
        val events = if (severity == null) emptyList() else text.ranges(case.typo)
        awaitHighlights(
            "${case.fixture} enabled=$enabled, no-unknown-event=$severity",
            editor,
        ) { snapshot ->
            snapshot.nativeWarning(text, case.nativeAttr) &&
                snapshot.hasHighlights(
                    emptyList(),
                    "Attribute @${case.typo} is not allowed here",
                    source = "HtmlUnknownAttribute",
                ) &&
                snapshot.lines().count { it.startsWith("$typeError TS2322") } == 1 &&
                snapshot.hasHighlights(events, "Unknown event '", severity ?: "WARNING") &&
                listOf("unknown-attr", case.nativeAttr).all { name ->
                    val ranges = if (enabled) text.ranges(name) else emptyList()
                    snapshot.hasHighlights(ranges, "Unknown attribute '$name'")
                }
        }
        checkFiles(files, target = case.fixture, editor = editor)
        at("@${case.typo}", 3, editor)
        if (severity == null) {
            val items = popup("ShowIntentionActions", "Edit HTML Fragment", editor = editor)
            check(items.none { it.equals(case.fixTitle, ignoreCase = true) }) {
                "Stale action ${case.fixTitle} in $items"
            }
        } else if (applyFix) {
            val fixed = files + ("app.ts" to text.replace("@${case.typo}=", case.fixedEvent))
            popup(
                "ShowIntentionActions",
                case.fixTitle,
                awaitResult = { checkFiles(fixed, target = case.fixture, editor = editor) },
                editor = editor,
            )
            action("\$Undo", editor)
            checkFiles(files, target = case.fixture, editor = editor)
        } else {
            popup("ShowIntentionActions", case.fixTitle, editor = editor)
        }
    }
}
