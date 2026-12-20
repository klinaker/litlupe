package io.github.litlupe

import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.Editor
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import kotlin.io.path.div
import kotlin.io.path.readText
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

// VFS recovery triggers a project-wide restart right after SettingsUiTest.
@Order(3)
class BrokenPinTest : EditorTest(Fixture.BROKEN_PIN) {
    @Test
    fun mismatchWarningAndRecovery() =
        scenario(expectation = ServerExpectation.TYPESCRIPT71, awaitInitialBackend = false) {
            val processes = session.processes
            val rootApp = timed("Open editor") { driver.openEditor("app.ts", 1.minutes, Fixture.STARTUP) }
            timed("Backend wait") { driver.awaitBackend(rootApp, session.root) }
            processes.verify(session.root)
            verifyParentDiagnostics(rootApp)
            val parentServer =
                processes
                    .running()
                    .filterValues { it == processes.script(session.root) }
                    .keys
                    .single()

            app = timed("Open editor") { driver.openEditor("app.ts", 1.minutes) }
            verifyBrokenState(parentServer, rootApp)
            repairAndVerifyRecovery(rootApp)
        }

    private fun pinNotifications(): List<String> =
        driver.withContext(EDT) {
            utility<NotificationProbe>().snapshot(singleProject()).lines().filter { project.toString() in it }
        }

    private fun verifyBrokenState(
        parentServer: ProcessHandle,
        rootApp: Editor,
    ) {
        val entry =
            waitFor(
                "broken pin warning notification for $project",
                operationTimeout,
                pollInterval,
                getter = ::pinNotifications,
                checker = { it.isNotEmpty() },
            ).single()
        val parts = entry.split('\t')
        check(parts[0] == "WARNING" && parts[1] == "LitLupe") { "Unexpected warning notification: $entry" }
        check("@litlupe/language-server@^99.0.0" in parts[2] && "Run the project install." in parts[2]) {
            "Unexpected broken pin content: $entry"
        }

        verifyParentDiagnostics(rootApp)
        verifyUnowned()
        val start = TimeSource.Monotonic.markNow()
        waitFor("broken pin stays unowned", operationTimeout, pollInterval) {
            verifyUnowned()
            start.elapsedNow() >= 1.seconds
        }
        check(parentServer.isAlive) { "Opening broken pin stopped the parent bundled server" }
        session.processes.verify(session.root)
    }

    private fun verifyUnowned() {
        session.processes.verify(project, ServerExpectation.NONE)
        driver.withReadAction(EDT) {
            val ideaProject = singleProject()
            val probe = utility<ProjectProbe>()
            val owner = probe.ownerRoot(ideaProject, (src / "app.ts").toString())
            check(owner.isEmpty()) { "Expected no owner for broken pin, got $owner" }
            val highlights = utility<DiagnosticProbe>().diagnostics(app)
            check(highlights.lines().none { "\tLSP" in it }) { "Unexpected LSP highlights in broken pin: $highlights" }
            val config = (project / "tsconfig.json").toString()
            check(!probe.hasStatus(ideaProject, config)) { "Unexpected server status for $config" }
        }
    }

    private fun repairAndVerifyRecovery(initialRootApp: Editor) {
        val processes = session.processes
        val installedManifest = (project / "node_modules/@litlupe/language-server/package.json").readText()
        val version =
            checkNotNull(Regex(""""version"\s*:\s*"([^"]+)"""").find(installedManifest)?.groupValues?.get(1)) {
                "Missing version in installed server manifest"
            }
        val validSpec = if ('-' in version) version else "^$version"
        val manifestPath = project / "package.json"
        val repaired = manifestPath.readText().replace("^99.0.0", validSpec)

        verifyUnowned()
        processes.capture()
        driver.withContext(EDT) { utility<ProjectProbe>().writeFile(manifestPath.toString(), repaired) }
        session.fixtures.expectConfig(Fixture.BROKEN_PIN, "package.json", repaired.toByteArray())
        processes.awaitExit()
        timed("Backend wait") { driver.awaitBackend(app, project) }
        timed("Backend wait") { driver.awaitBackend(initialRootApp, session.root) }

        val owner =
            driver.withReadAction(EDT) {
                utility<ProjectProbe>().ownerRoot(driver.singleProject(), (src / "app.ts").toString())
            }
        check(owner == project.toString()) { "Expected local owner $project after repair, got $owner" }
        processes.verify(project)
        processes.verify(session.root)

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

        val rootApp = timed("Reopen editor") { driver.openEditor("app.ts", target = Fixture.STARTUP) }
        verifyParentDiagnostics(rootApp)
        val notifications = pinNotifications()
        check(notifications.size == 1) { "Expected one broken pin notification after repair, got $notifications" }
    }

    private fun verifyParentDiagnostics(rootApp: Editor) {
        val startupApp =
            session.fixtures.original
                .getValue(Fixture.STARTUP)
                .getValue("app.ts")
        awaitDiagnostics(rootApp, startupApp) { snapshot ->
            "<ul> implicitly closes <p>" in snapshot && "Unknown event 'inpt'" in snapshot
        }
    }
}
