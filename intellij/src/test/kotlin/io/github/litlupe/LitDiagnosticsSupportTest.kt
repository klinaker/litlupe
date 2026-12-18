package io.github.litlupe

import org.eclipse.lsp4j.Diagnostic
import org.junit.Assert.assertEquals
import org.junit.Test

class LitDiagnosticsSupportTest {
    @Test fun implicitClosureTagsAreLiteralTextInTooltips() {
        val text = "<ul> implicitly closes <p>. Place </p> before <ul>."
        val diagnostic = Diagnostic().apply { message = text }

        assertEquals(
            "<html>&lt;ul&gt; implicitly closes &lt;p&gt;. Place &lt;/p&gt; before &lt;ul&gt;.</html>",
            LitDiagnosticsSupport.getTooltip(diagnostic),
        )
        assertEquals(text, LitDiagnosticsSupport.getMessage(diagnostic))
    }
}
