package io.github.litlupe

import com.intellij.codeInsight.completion.CompletionContributor
import com.intellij.codeInsight.completion.CompletionContributorEP
import com.intellij.codeInsight.completion.CompletionParameters
import com.intellij.codeInsight.completion.CompletionResultSet
import com.intellij.ide.plugins.PluginManagerCore
import com.intellij.openapi.extensions.PluginId
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.eclipse.lsp4j.CompletionItem
import org.eclipse.lsp4j.Position
import org.eclipse.lsp4j.Range
import org.eclipse.lsp4j.TextEdit
import org.eclipse.lsp4j.jsonrpc.messages.Either

class LitCompletionTest : BasePlatformTestCase() {
    class Contributor : CompletionContributor() {
        override fun fillCompletionVariants(
            parameters: CompletionParameters,
            result: CompletionResultSet,
        ) {
            val item = CompletionItem("</save-button>")
            val end = if (parameters.originalFile.name == "prefix.txt") 4 else 5
            item.textEdit = Either.forLeft(TextEdit(Range(Position(0, 0), Position(0, end)), item.label))
            val element = LitCompletionSupport.createLookupElement(parameters, item)
            result.withPrefixMatcher("</sa").addElement(checkNotNull(element))
            result.stopHere()
        }
    }

    private fun complete(file: String) {
        val plugin = checkNotNull(PluginManagerCore.getPlugin(PluginId.getId("io.github.litlupe")))
        val extension = CompletionContributorEP("TEXT", Contributor::class.java.name, plugin)
        CompletionContributor.EP.point.registerExtension(extension, testRootDisposable)
        myFixture.configureByText(file, "</sa<caret>>")
        myFixture.completeBasic()
    }

    fun testConsumesBracketCoveredByEdit() {
        complete("template.txt")
        assertEquals("</save-button>", myFixture.editor.document.text)
        myFixture.checkResult("</save-button><caret>")
    }

    fun testPreservesBracketOutsideEdit() {
        complete("prefix.txt")
        myFixture.checkResult("</save-button><caret>>")
    }
}
