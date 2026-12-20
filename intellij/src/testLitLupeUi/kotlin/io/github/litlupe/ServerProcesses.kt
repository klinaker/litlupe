package io.github.litlupe

import com.intellij.driver.sdk.waitFor
import java.nio.file.Path
import kotlin.io.path.div
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource

enum class ServerExpectation {
    TYPESCRIPT71,
    TYPESCRIPT6,
    NONE,
}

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

    fun script(project: Path): String = scripts.getValue(project)

    fun running() =
        servers(scripts.values).associateWith { process ->
            process.args().single { it in scripts.values }
        }

    fun verify(
        project: Path,
        expectation: ServerExpectation = ServerExpectation.TYPESCRIPT71,
    ) {
        val script = scripts.getValue(project)
        val matches = servers(listOf(script))
        if (expectation == ServerExpectation.NONE) {
            check(matches.isEmpty()) { "Expected no server running $script, found $matches" }
            return
        }
        val server = matches.singleOrNull() ?: error("Expected one server running $script, found $matches")
        observed.add(server)
        if (expectation == ServerExpectation.TYPESCRIPT6) {
            var quietSince: TimeMark? = null
            waitFor(
                "no TypeScript --api child of $server for one second",
                10.seconds,
                pollInterval,
                getter = {
                    val descendants = children(server)
                    observed.addAll(descendants)
                    check(server.isAlive) { "Server $server exited during fallback verification" }
                    descendants.filter { "--api" in it.args() }
                },
                checker = { compilers ->
                    quietSince = if (compilers.isEmpty()) quietSince ?: TimeSource.Monotonic.markNow() else null
                    quietSince?.let { it.elapsedNow() >= 1.seconds } == true
                },
            )
            println("Server $server ($script), no native compiler children")
            return
        }
        val compilers = children(server).filter { "--api" in it.args() }
        check(compilers.isNotEmpty()) { "No TypeScript --api child of $server" }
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
