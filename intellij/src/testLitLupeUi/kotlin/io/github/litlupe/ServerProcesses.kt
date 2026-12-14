package io.github.litlupe

import com.intellij.driver.sdk.waitFor
import java.nio.file.Path
import kotlin.io.path.div
import kotlin.time.Duration.Companion.seconds

/** Only follow descendants of this test JVM running the exact disposable project's bin. */
internal class ServerProcesses(project: Path) : AutoCloseable {
    private val script = (project / "node_modules/@litlupe/language-server/lib/cli.js").toString()
    private val observed = mutableSetOf<ProcessHandle>()

    private fun ProcessHandle.args() = info().arguments().orElse(emptyArray())

    private fun servers(): List<ProcessHandle> = ProcessHandle.current().descendants().use { children ->
        children.filter { process ->
            val args = process.args()
            script in args && "--stdio" in args
        }.toList()
    }

    private fun children(server: ProcessHandle) = server.descendants().use { it.toList() }

    fun verify() {
        val matches = servers()
        val server = matches.singleOrNull() ?: error("Expected one server running $script, found $matches")
        val compilers = children(server).filter { "--api" in it.args() }
        check(compilers.isNotEmpty()) { "No TypeScript --api child of $server" }
        observed.add(server)
        observed.addAll(compilers)
        println("Local server $server, compiler children $compilers")
    }

    fun capture() {
        servers().forEach {
            observed.add(it)
            observed.addAll(children(it))
        }
    }

    override fun close() {
        try {
            waitFor("LitLupe processes to exit", 15.seconds,
                getter = { observed.filter { it.isAlive } }, checker = { it.isEmpty() })
            println("LitLupe processes exited: $observed")
        } finally {
            observed.filter { it.isAlive }.forEach { it.destroyForcibly() }
        }
    }
}
