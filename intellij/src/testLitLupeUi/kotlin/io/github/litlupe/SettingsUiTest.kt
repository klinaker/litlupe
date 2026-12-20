package io.github.litlupe

import com.intellij.driver.client.Remote
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Project
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import kotlin.io.path.appendText

@Remote("io.github.litlupe.SettingsProbe", plugin = "io.github.litlupe.uiProbe")
interface SettingsProbe {
    fun open(project: Project)

    fun change(
        root: String,
        action: String,
    ): Boolean

    fun applyReset(): Boolean

    fun closed(): Boolean

    fun clients(project: Project): String

    fun checkRestored(project: Project)
}

// Exercise project-wide restarts while only startup and this fixture can have open files.
@Order(2)
class SettingsUiTest : EditorTest(Fixture.SETTINGS) {
    @Test
    fun overridesAndRecovery() =
        scenario {
            val processes = session.processes
            val originalServers = processes.running()
            val scripts = originalServers.values.sorted()
            check(scripts.isNotEmpty() && scripts.distinct() == scripts)
            awaitClients(scripts)
            verify("WARNING")
            val cleanup =
                AutoCloseable { driver.withContext(EDT) { utility<SettingsProbe>().checkRestored(singleProject()) } }
            cleanup.use {
                for ((change, severity) in listOf(
                    "error" to "ERROR",
                    "off" to null,
                    "Reset all overrides" to "WARNING",
                )) {
                    settings(change)
                    verify(severity)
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
                verify(null, enabled = false)

                settings("Enable")
                recovered(scripts)
            }
        }

    private fun settings(change: String) =
        withFocusedEditor {
            actions.appendText("LitLupe Settings: $change\n")
            timed("Settings $change") {
                driver.withContext(EDT) { utility<SettingsProbe>().open(singleProject()) }
                waitFor("LitLupe Settings $change", operationTimeout, pollInterval) {
                    driver.withContext(EDT) { utility<SettingsProbe>().change(project.toString(), change) }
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
            val running = session.processes.running()
            val actual = running.values.sorted()
            clients == expected && actual == scripts
        }
    }

    private fun recovered(scripts: List<String>) {
        driver.awaitBackend(app, project)
        awaitClients(scripts)
        session.processes.verify(project)
        verify("WARNING")
    }

    private fun verify(
        severity: String?,
        enabled: Boolean = true,
    ) {
        val text = original.getValue("app.ts")
        val typeError = text.ranges("typeError").single()
        val events = if (severity == null) emptyList() else text.ranges("clik")
        awaitHighlights("LitLupe enabled=$enabled, no-unknown-event=$severity") { snapshot ->
            snapshot.nativeWarning(text, "badattr") &&
                snapshot.noNativeWarning(text, "@clik") &&
                snapshot.lines().count { it.startsWith("$typeError TS2322") } == 1 &&
                snapshot.hasHighlights(events, "Unknown event '", severity ?: "WARNING") &&
                listOf("unknown-attr", "badattr").all { name ->
                    val ranges = if (enabled) text.ranges(name) else emptyList()
                    snapshot.hasHighlights(ranges, "Unknown attribute '$name'")
                }
        }
        checkFiles(original)
        at("@clik", 3)
        val fix = "Change event to '@click'"
        if (severity != null) {
            popup("ShowIntentionActions", fix)
        } else {
            val items = popup("ShowIntentionActions", "Edit HTML Fragment")
            check(items.none { it.equals(fix, ignoreCase = true) }) { "Stale action $fix in $items" }
        }
    }
}
