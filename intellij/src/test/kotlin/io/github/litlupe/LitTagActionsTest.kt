package io.github.litlupe

import com.intellij.openapi.editor.impl.DocumentImpl
import com.intellij.openapi.util.TextRange
import org.eclipse.lsp4j.Position
import org.eclipse.lsp4j.Range
import org.eclipse.lsp4j.TextEdit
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
            planTagRename(mapOf(*edits), documents.getValue(encoded), selected, "x-new", documents::get)

        assertEquals(listOf(TextRange(9, 14), selected), plan(plain to listOf(opening, closing, opening))?.get(app))
        assertNull(plan(plain to listOf(closing))?.size)
        assertNull(plan("other" to listOf(opening))?.size)
        assertNull(plan(plain to listOf(opening), encoded to listOf(closing))?.size)
        assertNull(plan(plain to listOf(opening), "missing" to listOf(closing))?.size)
        assertNull(plan(plain to listOf(opening, TextEdit(Range(Position(0, 4), Position(0, 9)), "x-new")))?.size)
        assertNull(plan(plain to listOf(opening, TextEdit(closing.range, "wrong")))?.size)
    }
}
