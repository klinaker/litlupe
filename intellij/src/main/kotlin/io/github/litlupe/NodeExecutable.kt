package io.github.litlupe

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager
import com.intellij.javascript.nodejs.interpreter.local.NodeJsLocalInterpreter
import com.intellij.openapi.project.Project
import java.util.concurrent.TimeUnit

private const val VERSION_TIMEOUT_SECONDS = 5L

internal fun nodeExecutable(
    project: Project,
    installation: Installation,
): String {
    val interpreter = NodeJsInterpreterManager.getInstance(project).interpreter
    val configured = interpreter?.let { NodeJsLocalInterpreter.tryCast(it)?.interpreterSystemDependentPath }
    for (node in listOfNotNull(configured, "node").distinct()) {
        val version = nodeVersion(node) ?: continue
        if (installation.supports(version)) return node
    }
    error("Select a local Node.js interpreter matching ${installation.engines}, or add one to PATH.")
}

private fun nodeVersion(node: String): String? {
    val process = runCatching { GeneralCommandLine(node, "--version").createProcess() }.getOrNull() ?: return null
    try {
        if (!process.waitFor(VERSION_TIMEOUT_SECONDS, TimeUnit.SECONDS) || process.exitValue() != 0) return null
        return process.inputStream.bufferedReader().use { it.readText().trim().removePrefix("v") }
    } finally {
        if (process.isAlive) process.destroyForcibly()
    }
}
