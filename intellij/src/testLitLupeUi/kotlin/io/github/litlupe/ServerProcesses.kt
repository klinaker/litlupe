package io.github.litlupe

import com.intellij.driver.sdk.waitFor
import java.nio.file.Path
import kotlin.io.path.div
import kotlin.time.Duration.Companion.seconds

/** Only follow descendants of this test JVM running the exact installed scripts. */
internal class ServerProcesses(
    root: Path,
    plugins: Path,
) : AutoCloseable {
    private val scripts =
        Fixture.entries
            .flatMap { input -> listOfNotNull(input.path, input.nested).map { input to it } }
            .associate { (input, dir) ->
                val project = root / dir
                val base = if (input == Fixture.STARTUP) plugins / "litlupe/server" else project
                project to (base / "node_modules/@litlupe/language-server/lib/cli.js").toFile().canonicalPath
            }
    private val observed = mutableSetOf<ProcessHandle>()

    private fun ProcessHandle.args() = info().arguments().orElse(emptyArray())

    private fun servers(scripts: Collection<String>): List<ProcessHandle> =
        ProcessHandle.current().descendants().use { children ->
            children
                .filter { process ->
                    val args = process.args()
                    "--stdio" in args && args.any { it in scripts }
                }.toList()
        }

    private fun children(server: ProcessHandle) = server.descendants().use { it.toList() }

    fun running() =
        servers(scripts.values).associateWith { process ->
            process.args().single { it in scripts.values }
        }

    fun verify(project: Path) {
        val script = scripts.getValue(project)
        val matches = servers(listOf(script))
        val server = matches.singleOrNull() ?: error("Expected one server running $script, found $matches")
        val compilers = children(server).filter { "--api" in it.args() }
        check(compilers.isNotEmpty()) { "No TypeScript --api child of $server" }
        observed.add(server)
        observed.addAll(compilers)
        println("Server $server ($script), compiler children $compilers")
    }

    fun capture() {
        servers(scripts.values).forEach {
            observed.add(it)
            observed.addAll(children(it))
        }
    }

    fun awaitExit() {
        waitFor(
            "LitLupe processes to exit",
            15.seconds,
            pollInterval,
            getter = { observed.filter { it.isAlive } },
            checker = { it.isEmpty() },
        )
    }

    override fun close() {
        try {
            awaitExit()
            println("LitLupe processes exited: $observed")
        } finally {
            observed.filter { it.isAlive }.forEach { it.destroyForcibly() }
        }
    }
}
