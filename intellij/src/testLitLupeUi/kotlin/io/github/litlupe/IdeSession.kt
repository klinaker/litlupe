package io.github.litlupe

import com.intellij.driver.client.Driver
import com.intellij.driver.client.impl.JmxHost
import com.intellij.driver.client.service
import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.getOpenProjects
import com.intellij.driver.sdk.isPluginLoaded
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import com.intellij.driver.sdk.waitForIndicators
import com.intellij.ide.starter.ci.CIServer
import com.intellij.ide.starter.ci.NoCIServer
import com.intellij.ide.starter.coroutine.CommonScope
import com.intellij.ide.starter.di.di
import com.intellij.ide.starter.driver.engine.BackgroundRun
import com.intellij.ide.starter.driver.engine.DriverOptions
import com.intellij.ide.starter.ide.IDETestContext
import com.intellij.ide.starter.ide.IdeProductProvider
import com.intellij.ide.starter.models.TestCase
import com.intellij.ide.starter.path.GlobalPaths
import com.intellij.ide.starter.plugins.PluginConfigurator
import com.intellij.ide.starter.project.LocalProjectInfo
import com.intellij.ide.starter.runner.IDEHandle
import com.intellij.ide.starter.runner.Starter
import com.intellij.ide.starter.runner.events.IdeLaunchEvent
import com.intellij.tools.ide.starter.bus.EventsBus
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.jupiter.api.extension.BeforeEachCallback
import org.junit.jupiter.api.extension.ExtensionContext
import org.kodein.di.DI
import org.kodein.di.bindSingleton
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.channels.FileChannel
import java.nio.file.Path
import java.nio.file.StandardOpenOption.CREATE
import java.nio.file.StandardOpenOption.WRITE
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.zip.ZipFile
import kotlin.io.path.copyTo
import kotlin.io.path.createDirectories
import kotlin.io.path.div
import kotlin.io.path.name
import kotlin.io.path.writeText
import kotlin.time.Duration.Companion.minutes

// Starter's runIdeWithDriver always proposes 7777 and 11111, even for concurrent checkouts.
private fun driverOptions(): DriverOptions {
    val host = InetAddress.getLoopbackAddress()
    return ServerSocket(0, 1, host).use { jmx ->
        ServerSocket(0, 1, host).use { rpc -> DriverOptions(host, jmx.localPort, rpc.localPort) }
    }
}

// On a shared Mac desktop, launching another IDEA can dismiss an editor popup.
// Coordinate only window activation and popup interactions. Projects and ports remain independent.
internal fun reserveDisplay(): FileChannel? {
    if (!System.getProperty("os.name").startsWith("Mac")) return null
    val lock = Path.of(System.getProperty("java.io.tmpdir"), "litlupe-ui-display.lock")
    val channel = FileChannel.open(lock, CREATE, WRITE)
    try {
        waitFor("Mac desktop available", 5.minutes) { channel.tryLock() != null }
        return channel
    } catch (e: Throwable) {
        channel.close()
        throw e
    }
}

// The root store owns the session even for --tests filters and failed scenarios.
// The Gradle suite uses one fork and Jupiter runs its editor actions serially.
internal class IdeExtension : BeforeEachCallback {
    override fun beforeEach(context: ExtensionContext) {
        val store = context.root.getStore(ExtensionContext.Namespace.create(IdeSession::class.java))
        (context.requiredTestInstance as EditorTest).session = store.computeIfAbsent(IdeSession::class.java)
    }
}

internal class IdeSession : AutoCloseable {
    val root: Path = Path.of(System.getProperty("litlupe.fixture")).toRealPath()
    val fixtures = timed("Suite", "Prepare scenarios") { FixtureSources(root) }
    private val processes = ServerProcesses(Fixture.entries.map { root / it.path })
    private val failures = ConcurrentLinkedQueue<String>()
    private val report = Path.of("build/ide-e2e-results/IDEA-${UUID.randomUUID()}").createDirectories()
    private var failed = false
    private var context: IDETestContext? = null
    private var background: BackgroundRun? = null

    // A failed activation must fail every case, never reuse a half-started IDE.
    private val ready by lazy { runCatching { start() } }

    private fun start(): BackgroundRun =
        reserveDisplay().use {
            // Starter otherwise cancels the IDE process at the end of the first JUnit class.
            CommonScope.perSuiteScopeForIdeActivities()
            val ide = timed("Suite", "Prepare IDEA") { createContext(root, report, failures) }
            context = ide
            val session = timed("Suite", "Launch IDEA") { launch(ide) }
            background = session
            session.driver.withContext {
                // Activation reloads plugins and can invalidate an already open TypeScript file.
                timed("Suite", "Activation wait") {
                    waitFor("IDEA Ultimate plugin loaded", 2.minutes, pollInterval) {
                        isPluginLoaded("com.intellij.modules.ultimate")
                    }
                }
                // Skip the default ten idle seconds. Editor readiness is checked again after backend startup.
                timed("Suite", "Initial indexing wait") { waitForIndicators(5.minutes, false) }
            }
            session
        }

    private fun launch(ide: IDETestContext): BackgroundRun {
        val options = ide.configureIde()
        val launched = CompletableDeferred<IDEHandle>()
        EventsBus.subscribeOnce(launched) { event: IdeLaunchEvent -> launched.complete(event.ideProcess) }
        val driver = Driver.create(JmxHost(address = options.address))
        val run = CommonScope.testSuiteSupervisorScope.async { ide.runIdeSuspending(runTimeout = 30.minutes) }
        run.invokeOnCompletion { error ->
            launched.completeExceptionally(error ?: IllegalStateException("IDE exited before launch"))
        }
        val handle =
            runBlocking {
                try {
                    withTimeout(5.minutes) { launched.await() }
                } catch (failure: Throwable) {
                    run.cancelAndJoin()
                    throw failure
                }
            }
        return BackgroundRun(run, driver, handle)
    }

    fun runScenario(
        project: Path,
        evidence: Path,
        test: Driver.(ServerProcesses) -> Unit,
    ) {
        try {
            val session = ready.getOrThrow()
            session.driver.withContext {
                try {
                    test(processes)
                    processes.verify(project)
                } catch (failure: Throwable) {
                    runCatching { takeScreenshot(evidence.name) }.onFailure(failure::addSuppressed)
                    throw failure
                } finally {
                    processes.capture()
                    runCatching { snapshot(evidence) }.onFailure { println("Editor unavailable: $it") }
                }
            }
        } catch (failure: Throwable) {
            failed = true
            throw failure
        }
    }

    // IU 263 can dispose the application before LSP termination callbacks run.
    // Keep it alive while the project closes and its language servers exit.
    private fun Driver.closeFixture() {
        processes.capture()
        withContext(EDT) {
            if (getOpenProjects().isNotEmpty()) {
                utility<Probe>().closeProject(singleProject())
                check(getOpenProjects().isEmpty()) { "Fixture project still open" }
                println("Fixture project closed")
            }
        }
        processes.awaitExit()
    }

    override fun close() {
        val home = context?.paths?.testHome ?: return
        val logs = home / "log"
        AutoCloseable { check(home.toFile().deleteRecursively()) { "Could not remove $home" } }.use { _ ->
            try {
                val result = timed("Suite", "Shutdown") { closeSession() } ?: return
                result.failureError?.let { throw it }
                (logs / "idea.log").toFile().forEachLine {
                    if ("FileBasedIndexTumbler - Index rescanning" in it) println(it)
                    if (" SEVERE - " in it || " ERROR - " in it || "UI was frozen" in it) failures.add(it)
                }
                check(result.exitCode == 0) { "IDE exited with ${result.exitCode}" }
                check(failures.isEmpty()) { failures.joinToString("\n") }
            } catch (failure: Throwable) {
                failed = true
                throw failure
            } finally {
                if (failed) collectLogs(logs)
            }
        }
    }

    private fun closeSession() =
        processes.use {
            val session = background ?: return@use null
            try {
                session.useDriverAndCloseIde { closeFixture() }
            } finally {
                if (session.process.isAlive) session.process.kill()
            }
        }

    private fun collectLogs(logs: Path) {
        runCatching {
            logs
                .toFile()
                .walkTopDown()
                .filter { it.isFile && it.extension in setOf("log", "png", "txt") }
                .forEach { file -> file.copyTo((report / "log").toFile().resolve(file.relativeTo(logs.toFile()))) }
        }.onFailure { println("Failed to collect IDEA logs: $it") }
    }
}

private fun createContext(
    project: Path,
    report: Path,
    failures: ConcurrentLinkedQueue<String>,
): IDETestContext {
    val build = Path.of("build/ui").toAbsolutePath()
    di =
        DI {
            extend(di)
            bindSingleton<CIServer>(overrides = true) {
                object : CIServer by NoCIServer {
                    override fun publishArtifact(
                        source: Path,
                        artifactPath: String,
                        artifactName: String,
                    ) = Unit

                    override fun reportTestFailure(
                        testName: String,
                        message: String,
                        details: String,
                        linkToLogs: String?,
                    ) {
                        failures.add("$testName $message\n$details")
                    }
                }
            }
            bindSingleton<GlobalPaths>(overrides = true) { object : GlobalPaths(build) {} }
        }
    val version = System.getProperty("litlupe.ide.version")
    val test = TestCase(IdeProductProvider.IU, LocalProjectInfo(project))
    // Starter's withBuildNumber clears the channel and omits RC builds from its search.
    val target =
        when (val channel = System.getProperty("litlupe.ide.channel")) {
            "release" -> test.useRelease(version)
            "eap" -> test.useEAP(version)
            "rc" -> test.useRC().let { it.onIDE(it.ideInfo.copy(buildNumber = version)) }
            else -> error("Unknown IDEA channel: $channel")
        }
    return Starter.newContext(report.name, target)
}

internal val pluginArchive: Path =
    Path.of(System.getProperty("litlupe.release.zip", System.getProperty("path.to.build.plugin")))

private fun IDETestContext.verifyRelease() {
    // Bind the installed JARs to the unsigned build from this checkout, including searchable options.
    ZipFile(System.getProperty("path.to.build.plugin")).use { build ->
        val jars =
            build
                .entries()
                .asSequence()
                .filterNot { it.isDirectory }
                .toList()
        check(jars.isNotEmpty())
        val installed = sourcesInPlugin(paths.pluginsDir.resolve("litlupe"))
        check(installed == jars.map { paths.pluginsDir.resolve(it.name) }.toSet()) { "Unexpected release files" }
        for (jar in jars) {
            val file = paths.pluginsDir.resolve(jar.name)
            check(file.toFile().readBytes().contentEquals(build.getInputStream(jar).readBytes())) {
                "Installed ${jar.name} differs from the current build"
            }
            println("Confirmed release payload: ${jar.name}")
        }
    }
}

private fun sourcesInPlugin(root: Path) =
    root
        .toFile()
        .walkTopDown()
        .filter { it.isFile }
        .map { it.toPath() }
        .toSet()

private fun IDETestContext.configureIde(): DriverOptions {
    // Keep unrelated activation errors, including slow SQL run configuration registration, out of idea.log.
    PluginConfigurator(this)
        .disablePlugins("com.jetbrains.station", "org.jetbrains.completion.full.line", "com.intellij.kubernetes")
        .disablePlugins("com.intellij.database")
        .installPluginFromPath(pluginArchive)
        .disablePlugins(
            // The fixture uses a local Node.js interpreter and no remote or JVM services.
            "Docker",
            "com.jetbrains.gateway",
            "com.jetbrains.plugins.webDeployment",
            "com.intellij.microservices.jvm",
        )
    if (System.getProperty("litlupe.release.zip") != null) verifyRelease()
    val probe = (paths.pluginsDir / "ui-probe/lib").createDirectories()
    Path.of(System.getProperty("litlupe.probe")).copyTo(probe / "probe.jar")
    // On first shutdown, IU-263 can try to persist the Windows-only profiler on macOS.
    val settings = (paths.configDir / "options").createDirectories()
    (settings / "profilerRunConfigurations.xml").writeText(
        """
        <application>
          <component name="ProfilerRunConfigurations">
            <profilerRunConfigurations />
            <knownConfigurationTypes><id>WinAsyncProfilerConfigurationType</id></knownConfigurationTypes>
          </component>
        </application>
        """.trimIndent(),
    )
    val options = driverOptions()
    applyVMOptionsPatch {
        options.systemProperties.forEach { (key, value) -> addSystemProperty(key, value) }
        addSystemProperty("idea.trust.all.projects", true)
        addSystemProperty("ide.show.tips.on.startup.default.value", false)
        // Only rescan on index changes. A forced scan during activation races the next plugin reload.
        addSystemProperty("run.index.rescanning.on.plugin.load.unload", false)
    }
    return options
}

private fun Driver.snapshot(report: Path) =
    withContext(EDT) {
        val editor = service<FileEditorManager>(singleProject()).getSelectedTextEditor() ?: return@withContext
        val caret = editor.getCaretModel().getOffset()
        val text = editor.getDocument().getText()
        (report / "editor.txt").writeText(
            "${editor.getVirtualFile().getPath()} at $caret\n" +
                text.take(caret) + "<caret>" + text.drop(caret),
        )
    }
