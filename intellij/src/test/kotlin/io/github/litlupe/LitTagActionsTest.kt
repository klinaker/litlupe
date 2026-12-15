package io.github.litlupe

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.impl.DocumentImpl
import com.intellij.openapi.util.TextRange
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.eclipse.lsp4j.DeleteFile
import org.eclipse.lsp4j.Position
import org.eclipse.lsp4j.Range
import org.eclipse.lsp4j.TextDocumentEdit
import org.eclipse.lsp4j.TextEdit
import org.eclipse.lsp4j.VersionedTextDocumentIdentifier
import org.eclipse.lsp4j.WorkspaceEdit
import org.eclipse.lsp4j.jsonrpc.messages.Either
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LitTagActionsTest {
    @Test fun customElementNames() {
        for (name in listOf("save-confirm", "x-v2.editor", "my-tag_name")) {
            assertTrue(name, validTagName(name))
        }
        for (name in listOf("button", "Save-icon", "-icon", "my tag", "x->", "font-face", "annotation-xml")) {
            assertFalse(name, validTagName(name))
        }
    }

    @Test fun renameUsesResolvedDocumentsAndChecksTheSelectedOccurrence() {
        val app = DocumentImpl("<x-old></x-old>")
        val other = DocumentImpl("<x-old></x-old>")
        val selected = TextRange(1, 6)
        val opening = TextEdit(Range(Position(0, 1), Position(0, 6)), "x-new")
        val closing = TextEdit(Range(Position(0, 9), Position(0, 14)), "x-new")
        val encoded = "file:///repo/%61pp.ts"
        val plain = "file:///repo/app.ts"
        val documents = mapOf(encoded to app, plain to app, "other" to other)

        fun plan(vararg edits: Pair<String, List<TextEdit>>) =
            WorkspaceEdit(mapOf(*edits)).planTagRename(app, selected, "x-new", { 0 }, documents::get)

        assertEquals(listOf(TextRange(9, 14), selected), plan(plain to listOf(opening, closing, opening))?.get(app))
        assertNull(plan(plain to listOf(closing))?.size)
        assertNull(plan("other" to listOf(opening))?.size)
        assertNull(plan(plain to listOf(opening), encoded to listOf(closing))?.size)
        assertNull(plan(plain to listOf(opening), "missing" to listOf(closing))?.size)
        assertNull(plan(plain to listOf(opening, TextEdit(Range(Position(0, 4), Position(0, 9)), "x-new")))?.size)
        assertNull(plan(plain to listOf(opening, TextEdit(closing.range, "wrong")))?.size)
    }
}

class VersionedTagRenameTest : BasePlatformTestCase() {
    fun testAllTargetsMustStillMatchTheirVersions() {
        val app = myFixture.addFileToProject("app.ts", "<x-old></x-old>").fileDocument
        val other = myFixture.addFileToProject("other.ts", "'x-old'").fileDocument
        val documents = mapOf("app" to app, "other" to other)
        val selected = TextRange(1, 6)
        val edit = TextEdit(Range(Position(0, 1), Position(0, 6)), "x-new")

        fun target(
            uri: String,
            version: Int?,
        ) = TextDocumentEdit(VersionedTextDocumentIdentifier(uri, version), listOf(edit))

        fun changes(version: Int?) =
            WorkspaceEdit(
                listOf(Either.forLeft(target("app", 4)), Either.forLeft(target("other", version))),
            )

        fun plan(workspace: WorkspaceEdit) =
            workspace.planTagRename(app, selected, "x-new", { if (it == app) 4 else 3 }, documents::get)

        val expected = mapOf(app to listOf(selected), other to listOf(selected))
        assertEquals(expected, plan(changes(3)))
        assertEquals(expected, plan(changes(null)))
        assertNull(plan(changes(2)))
        assertNull(plan(changes(3).apply { changes = mapOf("other" to listOf(edit)) }))
        val mixed = changes(3)
        mixed.documentChanges = mixed.documentChanges + Either.forRight(DeleteFile("other"))
        assertNull(plan(mixed))
        WriteCommandAction.runWriteCommandAction(project) { other.insertString(other.textLength, ";") }
        assertNull(plan(changes(null)))
    }

    fun testEscapedRegistrationMustMatchTheWholeLiteral() {
        val source = """customElements.define("x-\u006fld", Button)"""
        val document = myFixture.addFileToProject("button.ts", source).fileDocument
        val range = TextRange(source.indexOf("x-"), source.lastIndexOf('"'))
        assertTrue(matchesTag(project, document, range, "x-old"))
        assertFalse(matchesTag(project, document, range, "x-new"))
        assertFalse(matchesTag(project, document, TextRange(range.startOffset, range.endOffset - 1), "x-old"))
    }
}
