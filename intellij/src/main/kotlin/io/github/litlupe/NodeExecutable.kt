package io.github.litlupe

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager
import com.intellij.javascript.nodejs.interpreter.local.NodeJsLocalInterpreter
import com.intellij.openapi.project.Project
import java.util.concurrent.TimeUnit

internal fun nodeExecutable(project: Project, installation: Installation): String {
    val interpreter = NodeJsInterpreterManager.getInstance(project).interpreter
    val configured = interpreter?.let { NodeJsLocalInterpreter.tryCast(it)?.interpreterSystemDependentPath }
    for (node in listOfNotNull(configured, "node").distinct()) {
        val process = runCatching { GeneralCommandLine(node, "--version").createProcess() }.getOrNull() ?: continue
        try {
            if (!process.waitFor(5, TimeUnit.SECONDS) || process.exitValue() != 0) continue
            val version = process.inputStream.bufferedReader().use { it.readText().trim().removePrefix("v") }
            if (installation.supports(version)) return node
        } finally {
            if (process.isAlive) process.destroyForcibly()
        }
    }
    error("Select a local Node.js interpreter matching ${installation.engines}, or add one to PATH.")
}
