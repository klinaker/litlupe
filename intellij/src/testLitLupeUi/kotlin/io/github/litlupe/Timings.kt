package io.github.litlupe

import java.nio.file.Path
import kotlin.io.path.appendText
import kotlin.time.TimeSource

internal fun <T> EditorTest.timed(
    operation: String,
    block: () -> T,
) = timed(javaClass.simpleName, operation, block)

internal fun <T> timed(
    scope: String,
    operation: String,
    block: () -> T,
): T {
    val start = TimeSource.Monotonic.markNow()
    try {
        return block()
    } finally {
        val ms = start.elapsedNow().inWholeMilliseconds
        println("IDE E2E [$scope] $operation: $ms ms")
        runCatching {
            val row = listOf(scope, operation, ms).joinToString("\t", postfix = "\n")
            Path.of(System.getProperty("litlupe.timings")).appendText(row)
        }.onFailure { println("Could not record IDE timing: $it") }
    }
}
