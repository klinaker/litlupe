package io.github.litlupe

import com.intellij.driver.client.utility
import com.intellij.driver.model.OnDispatcher.EDT
import org.junit.jupiter.api.Test

private fun String.highlightsOverlapping(
    start: Int,
    end: Int,
): List<String> =
    lines().filter { line ->
        val range = line.substringBefore(' ')
        val separator = range.indexOf("..")
        if (separator < 0) return@filter false
        val first = range.substring(0, separator).toIntOrNull() ?: return@filter false
        val last = range.substring(separator + 2).toIntOrNull() ?: return@filter false
        first < end && last > start
    }

class CssInjectionTest : EditorTest(Fixture.CSS) {
    @Test
    fun cssDiagnosticsAroundInterpolation() =
        scenario {
            val source = original.getValue("app.ts")
            val fixed = source.replace("colour: red;", "color: red;")
            val colourOffset = source.indexOf("colour")
            check(colourOffset >= 0)
            val language =
                driver.withReadAction(EDT) { utility<DiagnosticProbe>().injection(app, colourOffset) }
            check(language == "CSS") { "Expected injected CSS at colour, got $language" }

            awaitCssState(source, typoPresent = true)
            at("colour", 0)
            withFocusedEditor {
                driver.withContext(EDT) { utility<Probe>().type(app, "color", replace = "colour") }
            }
            checkFiles(original + ("app.ts" to fixed))
            awaitCssState(fixed, typoPresent = false)
            action("\$Undo")
            checkFiles(original)
            awaitCssState(source, typoPresent = true)
        }

    private fun awaitCssState(
        text: String,
        typoPresent: Boolean,
    ) {
        val padding = "padding: \${gap};"
        val paddingStart = text.indexOf(padding)
        check(paddingStart >= 0)
        val paddingEnd = paddingStart + padding.length
        val stylesStart = text.indexOf("const styles = css`")
        check(stylesStart >= 0)
        val stylesEnd = text.indexOf("`;", stylesStart) + 2
        val expectedRanges = if (typoPresent) text.ranges("colour") else emptyList()
        awaitHighlights("CSS diagnostics (colour typo = $typoPresent)") { snapshot ->
            "Unknown attribute 'unknown-attr'" in snapshot &&
                snapshot.hasHighlights(expectedRanges, "Unknown property: 'colour'", "WARNING", "LSP") &&
                snapshot.highlightsOverlapping(paddingStart, paddingEnd).isEmpty() &&
                snapshot.highlightsOverlapping(stylesStart, stylesEnd).none { "\tERROR\t" in it }
        }
    }
}
