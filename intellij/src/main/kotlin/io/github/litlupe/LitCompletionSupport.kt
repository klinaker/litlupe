package io.github.litlupe

import com.intellij.codeInsight.completion.CompletionParameters
import com.intellij.codeInsight.lookup.LookupElement
import com.intellij.codeInsight.lookup.LookupElementDecorator
import com.intellij.lang.injection.InjectedLanguageManager
import com.intellij.platform.lsp.api.customization.LspCompletionSupport
import org.eclipse.lsp4j.CompletionItem
import org.eclipse.lsp4j.Position

internal object LitCompletionSupport : LspCompletionSupport() {
    override fun createLookupElement(
        parameters: CompletionParameters,
        item: CompletionItem,
    ): LookupElement? {
        val element = super.createLookupElement(parameters, item) ?: return null
        val edit = item.textEdit?.left ?: return element
        if (!edit.newText.startsWith("</") || !edit.newText.endsWith('>')) return element
        if (!coversClosingBracket(parameters, edit.range.end)) return element

        // IDEA uses the LSP range to match the prefix but only replaces text up to the caret.
        return LookupElementDecorator.withInsertHandler(element) { context, lookup ->
            lookup.delegate.handleInsert(context)
            val tail = context.tailOffset
            if (context.document.charsSequence.getOrNull(tail) == '>') {
                context.document.deleteString(tail, tail + 1)
            }
        }
    }

    private fun coversClosingBracket(
        parameters: CompletionParameters,
        end: Position,
    ): Boolean {
        val file = parameters.originalFile
        val injections = InjectedLanguageManager.getInstance(file.project)
        val document = injections.getTopLevelFile(file).viewProvider.document ?: return false
        val offset = injections.injectedToHost(file, parameters.offset)
        return document.charsSequence.getOrNull(offset) == '>' &&
            document.getLineNumber(offset) == end.line &&
            document.getLineStartOffset(end.line) + end.character == offset + 1
    }
}
