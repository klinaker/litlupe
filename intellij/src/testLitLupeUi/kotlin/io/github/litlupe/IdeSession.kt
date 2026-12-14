package io.github.litlupe

import com.intellij.driver.client.Driver
import com.intellij.driver.client.impl.JmxHost
import com.intellij.driver.client.service
import com.intellij.driver.model.OnDispatcher.EDT
import com.intellij.driver.sdk.FileEditorManager
import com.intellij.driver.sdk.isPluginLoaded
import com.intellij.driver.sdk.singleProject
import com.intellij.driver.sdk.waitFor
import com.intellij.driver.sdk.waitForIndicators
import com.intellij.ide.starter.ci.CIServer
import com.intellij.ide.starter.ci.NoCIServer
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.kodein.di.DI
import org.kodein.di.bindSingleton
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.channels.FileChannel
import java.nio.file.Path
import java.nio.file.StandardOpenOption.CREATE
import java.nio.file.StandardOpenOption.WRITE
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.io.path.*
import kotlin.time.Duration.Companion.minutes

// Starter's runIdeWithDriver always proposes 7777 and 11111, even for concurrent checkouts.
private fun driverOptions(): DriverOptions {
    val host = InetAddress.getLoopbackAddress()
    return ServerSocket(0, 1, host).use { jmx ->
        ServerSocket(0, 1, host).use { rpc -> DriverOptions(host, jmx.localPort, rpc.localPort) }
    }
}

// On a shared Mac desktop, launching another IDEA dismisses a completion popup.
// Coordinate only window activation and completion. Projects and ports remain independent.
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

internal fun runIde(project: Path, report: Path, test: Driver.(ServerProcesses) -> Unit) {
    val failures = ConcurrentLinkedQueue<String>()
    val build = Path.of("build/ui").toAbsolutePath()
    di = DI {
        extend(di)
        bindSingleton<CIServer>(overrides = true) {
            object : CIServer by NoCIServer {
                override fun publishArtifact(source: Path, artifactPath: String, artifactName: String) = Unit

                override fun reportTestFailure(testName: String, message: String, details: String, linkToLogs: String?) {
                    failures.add("$testName $message\n$details")
                }
            }
        }
        bindSingleton<GlobalPaths>(overrides = true) { object : GlobalPaths(build) {} }
    }
    val context = Starter.newContext(
        report.name,
        TestCase(IdeProductProvider.IU, LocalProjectInfo(project)).withVersion(System.getProperty("litlupe.ide.version"))
    )
    val home = context.paths.testHome
    val logs = home / "log"
    AutoCloseable { check(home.toFile().deleteRecursively()) { "Could not remove test profile $home" } }.use {
        try {
            val options = context.configureIde()
            val result = reserveDisplay().use { activation ->
                ServerProcesses(project).use { processes ->
                    context.launchIde(options, activation, processes, report, test)
                }
            }
            result.failureError?.let { throw it }
            (logs / "idea.log").toFile().forEachLine {
                if (" SEVERE - " in it || " ERROR - " in it || "UI was frozen" in it) failures.add(it)
            }
            check(result.exitCode == 0) { "IDE exited with ${result.exitCode}" }
            check(failures.isEmpty()) { failures.joinToString("\n") }
        } catch (failure: Throwable) {
            // Preserve the original failure even if collecting evidence or deleting the profile fails.
            runCatching {
                logs.toFile().walkTopDown().filter { it.isFile && it.extension in setOf("log", "png", "txt") }
                    .forEach { file -> file.copyTo((report / "log").toFile().resolve(file.relativeTo(logs.toFile()))) }
            }.onFailure(failure::addSuppressed)
            throw failure
        }
    }
}

private fun IDETestContext.configureIde(): DriverOptions {
    // Avoid Toolbox reconnects at shutdown and inline ML settings writes during SaveAll.
    PluginConfigurator(this).disablePlugins("com.jetbrains.station", "org.jetbrains.completion.full.line")
        .installPluginFromPath(Path.of(System.getProperty("path.to.build.plugin")))
    val probe = (paths.pluginsDir / "ui-probe/lib").createDirectories()
    Path.of(System.getProperty("litlupe.probe")).copyTo(probe / "probe.jar")
    // On first shutdown, IU-263 can try to persist the Windows-only profiler on macOS.
    val settings = (paths.configDir / "options").createDirectories()
    (settings / "profilerRunConfigurations.xml").writeText("""
        <application>
          <component name="ProfilerRunConfigurations">
            <profilerRunConfigurations />
            <knownConfigurationTypes><id>WinAsyncProfilerConfigurationType</id></knownConfigurationTypes>
          </component>
        </application>
    """.trimIndent())
    val options = driverOptions()
    applyVMOptionsPatch {
        options.systemProperties.forEach { (key, value) -> addSystemProperty(key, value) }
        addSystemProperty("idea.trust.all.projects", true)
        addSystemProperty("ide.show.tips.on.startup.default.value", false)
    }
    return options
}

private fun IDETestContext.launchIde(
    options: DriverOptions, activation: FileChannel?, processes: ServerProcesses, report: Path,
    test: Driver.(ServerProcesses) -> Unit
) = runBlocking {
    val launched = CompletableDeferred<IDEHandle>()
    EventsBus.subscribeOnce(launched) { event: IdeLaunchEvent -> launched.complete(event.ideProcess) }
    val run = async(Dispatchers.IO) { this@launchIde.runIdeSuspending(runTimeout = 10.minutes) }
    val driver = Driver.create(JmxHost(address = options.address))
    val ide = withTimeout(5.minutes) { launched.await() }
    try {
        BackgroundRun(run, driver, ide).useDriverAndCloseIde {
            try {
                // First-run activation reloads plugins and can invalidate an already open TypeScript file.
                waitFor("IDEA Ultimate plugin loaded", 2.minutes) { isPluginLoaded("com.intellij.modules.ultimate") }
                waitForIndicators(5.minutes)
                activation?.close()
                test(processes)
                processes.verify()
            } finally {
                processes.capture()
                runCatching { snapshot(report) }.onFailure { println("Editor unavailable: $it") }
            }
        }
    } finally {
        if (ide.isAlive) ide.kill()
    }
}

private fun Driver.snapshot(report: Path) = withContext(EDT) {
    val editor = service<FileEditorManager>(singleProject()).getSelectedTextEditor() ?: return@withContext
    val caret = editor.getCaretModel().getOffset()
    val text = editor.getDocument().getText()
    (report / "editor.txt").writeText("${editor.getVirtualFile().getPath()} at $caret\n" +
        text.take(caret) + "<caret>" + text.drop(caret))
}
