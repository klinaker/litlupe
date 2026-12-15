package io.github.litlupe

import com.intellij.lang.Language
import com.intellij.lang.css.CSSLanguage
import com.intellij.lang.ecmascript6.psi.ES6ImportDeclaration
import com.intellij.lang.injection.MultiHostInjector
import com.intellij.lang.injection.MultiHostRegistrar
import com.intellij.lang.javascript.injections.StringInterpolationErrorFilter
import com.intellij.lang.javascript.psi.JSExpression
import com.intellij.lang.javascript.psi.JSReferenceExpression
import com.intellij.lang.javascript.psi.ecma6.ES6TaggedTemplateExpression
import com.intellij.lang.javascript.psi.ecma6.JSStringTemplateExpression
import com.intellij.openapi.components.service
import com.intellij.openapi.util.text.StringUtil
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiLanguageInjectionHost
import com.intellij.psi.util.PsiTreeUtil

/**
 * Attempts injection only when the tag reference resolves within a Lit import.
 * Resolution can instead lead directly to the exported declaration.
 */
class LitTemplateInjector : MultiHostInjector {
    override fun elementsToInjectIn(): List<Class<out PsiElement>> = listOf(JSStringTemplateExpression::class.java)

    override fun getLanguagesToInject(
        registrar: MultiHostRegistrar,
        context: PsiElement,
    ) {
        val template = context as? JSStringTemplateExpression ?: return
        val host = template as? PsiLanguageInjectionHost ?: return
        val tag = litTagName(template) ?: return
        if (!context.project
                .service<LitLupeSettings>()
                .model.injection
        ) {
            return
        }
        val language = languageFor(tag) ?: return
        val ranges = template.stringRangesWithEmpty
        if (ranges.isEmpty() || ranges.all { it.length == 0 }) return

        registrar.startInjecting(language)
        val arguments = template.arguments
        ranges.forEachIndexed { index, range ->
            if (range.length == 0) return@forEachIndexed
            val suffix = if (index < arguments.size) placeholder(tag) else null
            registrar.addPlace(null, suffix, host, range)
        }
        if (ranges.size > 1) {
            StringInterpolationErrorFilter.register(registrar)
        }
        registrar.doneInjecting()
    }

    private fun litTagName(template: JSStringTemplateExpression): String? {
        val tagged = template.parent as? ES6TaggedTemplateExpression ?: return null
        val reference = tagReference(tagged, template) ?: return null
        val name = reference.referenceName ?: return null
        if (name !in LIT_TAGS) return null
        if (!importedFromLit(reference)) return null
        return name
    }

    private fun tagReference(
        tagged: ES6TaggedTemplateExpression,
        template: JSStringTemplateExpression,
    ): JSReferenceExpression? =
        tagged.children.firstOrNull {
            it !== template && it is JSExpression
        } as? JSReferenceExpression

    private fun importedFromLit(reference: JSReferenceExpression): Boolean {
        val resolved = reference.resolve() ?: return false
        val declaration = PsiTreeUtil.getParentOfType(resolved, ES6ImportDeclaration::class.java) ?: return false
        val quoted = declaration.fromClause?.referenceText ?: return false
        return isLitImportModule(StringUtil.unquoteString(quoted))
    }

    private fun languageFor(tag: String): Language? =
        when (tag) {
            "css" -> CSSLanguage.INSTANCE
            "svg" -> Language.findLanguageByID("SVG") ?: Language.findLanguageByID("HTML")
            else -> Language.findLanguageByID("HTML")
        }

    private fun placeholder(tag: String): String = if (tag == "css") "initial" else "lit"

    private companion object {
        val LIT_TAGS = setOf("html", "svg", "css")
    }
}

private val LIT_IMPORT_MODULES =
    setOf(
        "lit",
        "lit-html",
        "lit-element",
        "lit/html.js",
        "lit/static-html.js",
        "lit-html/static.js",
    )

internal fun isLitImportModule(moduleSpecifier: String): Boolean = moduleSpecifier in LIT_IMPORT_MODULES
