package io.github.litlupe

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LitTracingActionsTest {
    @Test
    fun formatsStartStatusMessage() {
        val status =
            TracingStatusParams().apply {
                action = "start"
                active = true
                dir = "/tmp/litlupe-trace"
            }
        assertEquals("Performance recording started. Shards: /tmp/litlupe-trace", formatStatusMessage(status))
    }

    @Test
    fun formatsStopAndDumpStatusMessages() {
        val stop =
            TracingStatusParams().apply {
                action = "stop"
                active = false
                traceFile = "/tmp/litlupe-trace/trace.json"
                eventCount = 42
            }
        assertEquals(
            "Performance trace saved (42 events): /tmp/litlupe-trace/trace.json",
            formatStatusMessage(stop),
        )

        val dump =
            TracingStatusParams().apply {
                action = "dump"
                rolling = true
                traceFile = "/tmp/litlupe-rolling/trace.json"
                eventCount = 15
            }
        assertEquals(
            "Performance trace saved (15 events): /tmp/litlupe-rolling/trace.json",
            formatStatusMessage(dump),
        )
    }

    @Test
    fun formatsRollingToggleAndUnknownActions() {
        val enabled =
            TracingStatusParams().apply {
                action = "rolling"
                rolling = true
            }
        assertEquals("60-second rolling trace buffer enabled.", formatStatusMessage(enabled))

        val disabled =
            TracingStatusParams().apply {
                action = "rolling"
                rolling = false
            }
        assertEquals("60-second rolling trace buffer disabled.", formatStatusMessage(disabled))

        val unknown = TracingStatusParams().apply { action = "other" }
        assertNull(formatStatusMessage(unknown))
    }
}
