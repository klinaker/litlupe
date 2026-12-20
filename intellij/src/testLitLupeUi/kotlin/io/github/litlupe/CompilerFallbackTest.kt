package io.github.litlupe

import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.div
import kotlin.time.Duration.Companion.minutes

class CompilerFallbackTest : EditorTest(Fixture.FALLBACK) {
    @Test
    fun fallbackNotificationAndExplicitTs6() =
        scenario(expectation = ServerExpectation.TYPESCRIPT6, awaitInitialBackend = false) {
            val rootApp = timed("Open editor") { driver.openEditor("app.ts", 1.minutes, Fixture.STARTUP) }
            timed("Backend wait") { driver.awaitBackend(rootApp, session.root) }
            session.processes.verify(session.root)

            app = timed("Open editor") { driver.openEditor("app.ts", 1.minutes) }
            timed("Backend wait") { driver.awaitBackend(app, project, expected = "typescript6") }
            app = timed("Recheck editor") { driver.openEditor("app.ts", 5.minutes) }
            session.processes.verify(project, ServerExpectation.TYPESCRIPT6)

            val fallbackConfig = (project / "tsconfig.json").toString()
            val explicitConfig = (project / "explicit/tsconfig.json").toString()
            verifyFallbackNotification(fallbackConfig)
            openConfigFromNotification(fallbackConfig)
            verifyFallbackFix()
            verifyExplicitTs6Quiet(explicitConfig)
        }

    private fun verifyFallbackNotification(fallbackConfig: String) {
        val ideaProject = driver.singleProject()
        val entry =
            waitFor(
                "TypeScript 6 fallback notification for $fallbackConfig",
                operationTimeout,
                pollInterval,
                getter = {
                    val lines =
                        driver.withContext(EDT) {
                            utility<NotificationProbe>().snapshot(ideaProject).lines().filter(String::isNotBlank)
                        }
                    lines.filter { fallbackConfig in it }
                },
                checker = { it.size == 1 },
            ).single()
        val parts = entry.split('\t')
        check(parts[0] == "WARNING") { "Expected WARNING notification, got $entry" }
        check(parts[1] == "LitLupe is using the TypeScript 6 backend") { "Unexpected title in $entry" }
        val lower = parts[2].lowercase()
        check("rejected" in lower && "target" in lower) { "Expected rejected target reason in $entry" }
        check("Open LitLupe Settings" in parts[3].split(',')) { "Missing Settings action in $entry" }
    }

    private fun openConfigFromNotification(fallbackConfig: String) {
        val ideaProject = driver.singleProject()
        val invoked =
            driver.withContext(EDT) {
                utility<NotificationProbe>().invokeAction(ideaProject, fallbackConfig, "Open LitLupe Settings")
            }
        check(invoked) { "Could not invoke Open LitLupe Settings for $fallbackConfig" }
        val rootConfig = (session.root / "tsconfig.json").toString()
        val expectedStatuses = "$rootConfig=typescript71\n$fallbackConfig=typescript6"
        val rcPath = project / ".litluperc.json"
        waitFor("Settings status verification and Open .litluperc.json", operationTimeout, pollInterval) {
            driver.withContext(EDT) {
                utility<SettingsProbe>().verifyAndOpenConfig(expectedStatuses, rcPath.toString())
            }
        }
        waitFor("Settings closed", operationTimeout, pollInterval) {
            driver.withContext(EDT) { utility<SettingsProbe>().closed() }
        }
        val manager = driver.service<FileEditorManager>(ideaProject)
        waitFor("$rcPath selected", operationTimeout, pollInterval) {
            driver.withContext(EDT) {
                val selected = manager.getSelectedTextEditor() ?: return@withContext false
                Path.of(selected.getVirtualFile().getPath()) == rcPath
            }
        }
    }

    private fun verifyFallbackFix() {
        app = timed("Reopen editor") { driver.openEditor("app.ts") }
        val source = original.getValue("app.ts")
        val fixed = source.replace(".busi=", ".busy=")
        awaitDiagnostics()
        at(".busi", 3)
        choose("ShowIntentionActions", "Change property to '.busy'") {
            checkFiles(original + ("app.ts" to fixed))
        }
        awaitDiagnostics()
        action("\$Undo")
        checkFiles(original)
        awaitDiagnostics()
    }

    private fun verifyExplicitTs6Quiet(explicitConfig: String) {
        val explicitApp = timed("Open editor") { driver.openEditor("explicit/src/app.ts", 1.minutes) }
        timed("Backend wait") {
            driver.awaitBackend(explicitApp, project / "explicit", expected = "typescript6", ownerRoot = project)
        }
        awaitDiagnostics(explicitApp, original.getValue("explicit/src/app.ts"))
        val ideaProject = driver.singleProject()
        val fallbackConfig = (project / "tsconfig.json").toString()
        val lines =
            driver.withContext(EDT) {
                utility<NotificationProbe>().snapshot(ideaProject).lines().filter(String::isNotBlank)
            }
        check(lines.none { explicitConfig in it }) { "Unexpected notification for explicit TS 6: $lines" }
        check(lines.count { fallbackConfig in it } == 1) { "Duplicate fallback notification: $lines" }
    }
}
