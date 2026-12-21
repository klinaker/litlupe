package io.github.litlupe

import com.intellij.lang.Language
import com.intellij.lang.injection.InjectedLanguageManager
import com.intellij.lang.injection.MultiHostRegistrar
import com.intellij.lang.javascript.psi.ecma6.JSStringTemplateExpression
import com.intellij.openapi.util.Key
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiLanguageInjectionHost
import com.intellij.psi.util.PsiTreeUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase

private data class RecordedPlace(
    val prefix: String?,
    val suffix: String?,
    val range: TextRange,
)

private data class RecordedInjection(
    val languageId: String,
    val places: List<RecordedPlace>,
    val userDataKeys: List<Key<*>>,
)

private class RecordingRegistrar : MultiHostRegistrar {
    val injections = mutableListOf<RecordedInjection>()
    private var currentLanguage: String? = null
    private val places = mutableListOf<RecordedPlace>()
    private val keys = mutableListOf<Key<*>>()

    override fun startInjecting(language: Language): MultiHostRegistrar {
        currentLanguage = language.id
        places.clear()
        keys.clear()
        return this
    }

    override fun addPlace(
        prefix: String?,
        suffix: String?,
        host: PsiLanguageInjectionHost,
        rangeInsideHost: TextRange,
    ): MultiHostRegistrar {
        places.add(RecordedPlace(prefix, suffix, rangeInsideHost))
        return this
    }

    override fun <T : Any?> putInjectedFileUserData(
        key: Key<T>,
        value: T?,
    ): MultiHostRegistrar {
        keys.add(key)
        return this
    }

    override fun doneInjecting() {
        val id = checkNotNull(currentLanguage)
        injections.add(RecordedInjection(id, places.toList(), keys.toList()))
        currentLanguage = null
    }
}

class LitTemplateInjectorTest : BasePlatformTestCase() {
    private val source =
        $$"""
        import { html, svg, css } from 'lit';
        const value = 'ok';
        const markup = html`<div title=${value}></div>`;
        const icon = svg`<circle r=${value} />`;
        const gap = css`8px`;
        const styles = css`
            :host {
                padding: ${gap};
                colour: red;
            }
        `;
        """.trimIndent()

    fun testInjectsLitTemplatesWithPlaceholdersAndRespectsToggle() {
        val file = myFixture.configureByText("view.ts", source)
        val templates = PsiTreeUtil.findChildrenOfType(file, JSStringTemplateExpression::class.java).toList()
        val injector = LitTemplateInjector()
        val settings = project.getService(LitLupeSettings::class.java)

        val enabled = collectInjections(injector, templates)
        assertEquals(3, enabled.count { it.userDataKeys.isNotEmpty() })

        val htmlInjection = enabled.single { it.languageId == "HTML" }
        assertEquals(listOf("lit", null), htmlInjection.places.map { it.suffix })

        val svgInjection =
            enabled.single { it.languageId == "SVG" || (it.languageId == "HTML" && it !== htmlInjection) }
        assertEquals(listOf("lit", null), svgInjection.places.map { it.suffix })

        val cssInjections = enabled.filter { it.languageId == "CSS" }
        assertEquals(2, cssInjections.size)
        val interpolatedCss = cssInjections.single { it.places.size == 2 }
        assertEquals(listOf("initial", null), interpolatedCss.places.map { it.suffix })
        assertTrue(interpolatedCss.userDataKeys.isNotEmpty())

        val previous = settings.model.injection
        try {
            settings.model = settings.model.copy(injection = false)
            assertTrue(collectInjections(injector, templates).isEmpty())
        } finally {
            settings.model = settings.model.copy(injection = previous)
        }
    }

    fun testHtmlInjectionDependsOnImportModule() {
        fun injections(module: String): List<RecordedInjection> {
            val text = "import { html } from '$module'; html`<div title=\${x}></div>`;"
            val file = myFixture.configureByText("view.ts", text)
            val template = PsiTreeUtil.findChildrenOfType(file, JSStringTemplateExpression::class.java).single()
            return collectInjections(LitTemplateInjector(), listOf(template))
        }
        assertTrue(injections("./other").isEmpty())
        assertEquals("HTML", injections("lit-html").single().languageId)
    }

    fun testMultilineCssInterpolationProducesNoErrors() {
        val file = myFixture.configureByText("styles.ts", source)
        val offset = source.indexOf("colour")
        val injected = InjectedLanguageManager.getInstance(project).findInjectedElementAt(file, offset)
        assertEquals("CSS", injected?.containingFile?.language?.id)

        val padding = "padding: \${gap};"
        val start = source.indexOf(padding)
        val end = start + padding.length
        val errors =
            myFixture.doHighlighting().filter { info ->
                info.severity.name == "ERROR" && info.startOffset < end && info.endOffset > start
            }
        assertTrue("Unexpected CSS errors around interpolation: $errors", errors.isEmpty())
    }

    private fun collectInjections(
        injector: LitTemplateInjector,
        templates: List<JSStringTemplateExpression>,
    ): List<RecordedInjection> {
        val registrar = RecordingRegistrar()
        for (template in templates) {
            injector.getLanguagesToInject(registrar, template)
        }
        return registrar.injections
    }
}
