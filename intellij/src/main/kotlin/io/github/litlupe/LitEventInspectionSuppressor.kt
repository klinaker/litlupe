package io.github.litlupe

import com.intellij.codeInspection.InspectionSuppressor
import com.intellij.codeInspection.SuppressQuickFix
import com.intellij.lang.ecmascript6.psi.ES6ImportSpecifier
import com.intellij.lang.ecmascript6.psi.ES6ImportedBinding
import com.intellij.lang.injection.InjectedLanguageManager
import com.intellij.lang.javascript.psi.JSReferenceExpression
import com.intellij.lang.javascript.psi.ecma6.ES6TaggedTemplateExpression
import com.intellij.lang.javascript.psi.resolve.JSResolveResult
import com.intellij.openapi.util.text.StringUtil
import com.intellij.psi.ElementManipulators
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiLiteralValue
import com.intellij.psi.PsiNamedElement
import com.intellij.psi.util.PsiTreeUtil

class LitEventInspectionSuppressor : InspectionSuppressor {
    override fun isSuppressedFor(
        element: PsiElement,
        toolId: String,
    ): Boolean {
        if (toolId != "HtmlUnknownAttribute") return false
        // The inspection reports the name token. Use platform PSI across the XML plugin split in 2026.3.
        val attribute = element.parent as? PsiNamedElement ?: return false
        val name = attribute.name ?: return false
        if (!name.startsWith('@') || name.length < 2 || !element.textMatches(name)) return false
        val value = attribute.lastChild ?: return false
        if (value !is PsiLiteralValue) return false
        val manager = InjectedLanguageManager.getInstance(element.project)
        val template = manager.getInjectionHost(attribute)?.parent as? ES6TaggedTemplateExpression ?: return false
        return isSingleBinding(manager, template, attribute, value, element) && isLitTemplate(template)
    }

    private fun isSingleBinding(
        manager: InjectedLanguageManager,
        template: ES6TaggedTemplateExpression,
        attribute: PsiNamedElement,
        value: PsiElement,
        element: PsiElement,
    ): Boolean {
        val host = template.templateExpression ?: return false
        val range = ElementManipulators.getValueTextRange(value).shiftRight(value.textRange.startOffset)
        if (range.isEmpty) return false
        // HTML parses the slash in an unquoted `@click=${handler}/>` as part of the value.
        val trailingSlash = value.text.endsWith('/') && attribute.nextSibling?.textMatches(">") == true
        val bindingEnd = if (trailingSlash) range.endOffset - 1 else range.endOffset

        // Injected HTML can merge adjacent expressions. Require exactly one gap in the JS template.
        val base = host.textRange.startOffset
        val parts = host.stringRangesWithEmpty
        val nameStart = manager.injectedToHost(element, element.textRange.startOffset) - base
        val i = parts.indexOfFirst { it.contains(nameStart) }
        if (i < 0 || i == parts.lastIndex || nameStart + element.textLength > parts[i].endOffset) return false
        val start = manager.injectedToHost(value, range.startOffset, true) - base
        val end = manager.injectedToHost(value, bindingEnd, false) - base
        return start == parts[i].endOffset && end == parts[i + 1].startOffset
    }

    override fun getSuppressActions(
        element: PsiElement?,
        toolId: String,
    ): Array<SuppressQuickFix> = emptyArray()

    private fun resolveImport(reference: JSReferenceExpression): PsiElement? {
        if (reference.qualifier != null) return null
        val result = reference.multiResolve(false).singleOrNull() ?: return null
        // With Lit installed the target is its declaration, and the import is on the resolve result.
        return (result as? JSResolveResult)?.getES6Import() ?: result.element
    }

    private fun isLitTemplate(template: ES6TaggedTemplateExpression): Boolean {
        val tag = template.tag as? JSReferenceExpression ?: return false
        val reference = (tag.qualifier ?: tag) as? JSReferenceExpression ?: return false
        val imported = resolveImport(reference) ?: return false
        val (name, declaration) =
            if (reference === tag) {
                val specifier =
                    PsiTreeUtil.getParentOfType(imported, ES6ImportSpecifier::class.java, false) ?: return false
                specifier.referenceName to specifier.declaration
            } else {
                if (imported !is ES6ImportedBinding || !imported.isNamespaceImport) return false
                tag.referenceName to imported.declaration
            }
        if (name != "html" && name != "svg") return false
        val module = declaration?.fromClause?.referenceText ?: return false
        return isLitImportModule(StringUtil.unquoteString(module))
    }
}
