package io.github.litlupe

import com.intellij.codeInsight.daemon.impl.IntentionsUI
import com.intellij.codeInsight.navigation.actions.GotoDeclarationHandler
import com.intellij.ide.TitledHandler
import com.intellij.lang.injection.InjectedLanguageManager
import com.intellij.lang.javascript.psi.JSLiteralExpression
import com.intellij.lang.javascript.psi.ecma6.ES6TaggedTemplateExpression
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.DataContext
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.command.undo.BasicUndoableAction
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.ui.InputValidator
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.ReadonlyStatusHandler
import com.intellij.platform.lsp.api.LspClient
import com.intellij.platform.lsp.api.LspClientManager
import com.intellij.platform.lsp.api.LspServerState
import com.intellij.platform.lsp.util.getLsp4jPosition
import com.intellij.platform.lsp.util.getOffsetInDocument
import com.intellij.platform.lsp.util.getRangeInDocument
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.intellij.psi.PsiManager
import com.intellij.psi.PsiNamedElement
import com.intellij.psi.util.PsiTreeUtil
import com.intellij.refactoring.rename.RenameHandler
import org.eclipse.lsp4j.DefinitionParams
import org.eclipse.lsp4j.RenameParams
import org.eclipse.lsp4j.TextDocumentPositionParams
import org.eclipse.lsp4j.TextEdit

private data class LitTag(
    val name: String,
    val client: LspClient,
    val origin: TextDocumentPositionParams,
    val document: Document,
    val range: TextRange,
)

// HTML owns the injected editor. Map both tag names to the opening name in the TS/JS document.
private fun litTag(element: PsiElement): LitTag? {
    val tag = element.parent as? PsiNamedElement ?: return null
    if (tag.firstChild?.textMatches("<") != true) return null
    val name = tag.name ?: return null
    if ('-' !in name || !element.textMatches(name)) return null
    val manager = InjectedLanguageManager.getInstance(tag.project)
    val host = manager.getInjectionHost(tag) ?: return null
    if (host.parent !is ES6TaggedTemplateExpression) return null
    val file = host.containingFile.virtualFile ?: return null
    if (!file.isTypeScriptOrJavaScript()) return null
    val client =
        LspClientManager
            .getInstance(tag.project)
            .getClients(LitIntegrationProvider::class.java)
            .firstOrNull { it.state == LspServerState.Running && it.descriptor.isSupportedFile(file) } ?: return null
    val document = FileDocumentManager.getInstance().getDocument(file) ?: return null
    val offset = manager.injectedToHost(tag, tag.textRange.startOffset + 1)
    if (!document.charsSequence.startsWith(name, offset)) return null
    val origin = TextDocumentPositionParams(client.getDocumentIdentifier(file), getLsp4jPosition(document, offset + 1))
    return LitTag(name, client, origin, document, TextRange.from(offset, name.length))
}

class LitTagDeclarationHandler : GotoDeclarationHandler {
    override fun getGotoDeclarationTargets(
        sourceElement: PsiElement?,
        offset: Int,
        editor: Editor,
    ): Array<PsiElement>? {
        val tag = litTag(sourceElement ?: return null) ?: return null
        val params = DefinitionParams(tag.origin.textDocument, tag.origin.position)
        val locations = tag.client.sendRequestSync { it.textDocumentService.definition(params) }?.left ?: return null
        return locations
            .mapNotNull { location ->
                val file = tag.client.descriptor.findFileByUri(location.uri) ?: return@mapNotNull null
                val doc = FileDocumentManager.getInstance().getDocument(file) ?: return@mapNotNull null
                val start = getOffsetInDocument(doc, location.range.start) ?: return@mapNotNull null
                PsiManager.getInstance(tag.client.project).findFile(file)?.findElementAt(start)
            }.toTypedArray()
            .takeIf { it.isNotEmpty() }
    }
}

class LitTagRenameHandler :
    RenameHandler,
    TitledHandler {
    override fun getActionTitle() = "Rename Lit element across project"

    private fun target(context: DataContext): LitTag? {
        val editor = CommonDataKeys.EDITOR.getData(context) ?: return null
        val file = CommonDataKeys.PSI_FILE.getData(context) ?: return null
        val offset = editor.caretModel.offset
        return file.findElementAt(offset)?.let(::litTag)
            ?: if (offset > 0) file.findElementAt(offset - 1)?.let(::litTag) else null
    }

    override fun isAvailableOnDataContext(dataContext: DataContext) = target(dataContext) != null

    override fun invoke(
        project: Project,
        elements: Array<out PsiElement>,
        dataContext: DataContext,
    ) {
        rename(project, dataContext)
    }

    override fun invoke(
        project: Project,
        editor: Editor?,
        file: PsiFile?,
        dataContext: DataContext?,
    ) {
        if (dataContext != null) rename(project, dataContext)
    }

    private fun rename(
        project: Project,
        context: DataContext,
    ) {
        val tag = target(context) ?: return
        val name =
            Messages.showInputDialog(
                project,
                "New name for <${tag.name}>",
                actionTitle,
                null,
                tag.name,
                object : InputValidator {
                    override fun checkInput(inputString: String) = validTagName(inputString)

                    override fun canClose(inputString: String) = checkInput(inputString)
                },
            ) ?: return
        if (name == tag.name) return
        val params = RenameParams(tag.origin.textDocument, tag.origin.position, name)
        var changes: Map<String, List<TextEdit>>? = null
        val request =
            Runnable {
                changes = tag.client.sendRequestSync { it.textDocumentService.rename(params) }?.changes
            }
        if (!ProgressManager.getInstance().runProcessWithProgressSynchronously(
                request,
                actionTitle,
                true,
                project,
            )
        ) {
            return
        }
        if (!applyChanges(tag, name, changes.orEmpty())) {
            val message = "Could not safely rename <${tag.name}>. Check the project and try again."
            Messages.showErrorDialog(project, message, actionTitle)
        }
    }

    private fun applyChanges(
        tag: LitTag,
        name: String,
        changes: Map<String, List<TextEdit>>,
    ): Boolean {
        val project = tag.client.project
        val manager = FileDocumentManager.getInstance()
        val edits =
            planTagRename(changes, tag.document, tag.range, name) { uri ->
                val file = tag.client.descriptor.findFileByUri(uri) ?: return@planTagRename null
                if (ProjectFileIndex.getInstance(project).isInContent(file)) manager.getDocument(file) else null
            } ?: return false
        val files = edits.keys.map { manager.getFile(it) ?: return false }
        if (ReadonlyStatusHandler.getInstance(project).ensureFilesWritable(files).hasReadonlyFiles()) return false
        // The server returns unversioned changes. Validate every original name before changing any document.
        for ((doc, ranges) in edits) {
            if (!doc.isWritable || ranges.any { !matchesTag(project, doc, it, tag.name) }) return false
        }
        WriteCommandAction.writeCommandAction(project).withName(actionTitle).withGlobalUndo().run<RuntimeException> {
            // XML quick fixes retain the injected name token when the host changes, including on Undo.
            val intentions = IntentionsUI.getInstance(project)
            intentions.invalidate()
            UndoManager.getInstance(project).undoableActionPerformed(
                object : BasicUndoableAction(tag.document) {
                    override fun undo() = intentions.invalidate()

                    override fun redo() = intentions.invalidate()
                },
            )
            edits.forEach { (doc, ranges) ->
                ranges.forEach { doc.replaceString(it.startOffset, it.endOffset, name) }
            }
        }
        return true
    }
}

// Different URI spellings can resolve to the same document.
internal fun planTagRename(
    changes: Map<String, List<TextEdit>>,
    origin: Document,
    selected: TextRange,
    name: String,
    resolve: (String) -> Document?,
): Map<Document, List<TextRange>>? {
    val edits = mutableMapOf<Document, List<TextRange>>()
    for ((uri, replacements) in changes) {
        val document = resolve(uri) ?: return null
        if (document in edits) return null
        val ranges =
            replacements
                .map {
                    if (it.newText != name) return null
                    getRangeInDocument(document, it.range) ?: return null
                }.distinct()
                .sortedByDescending { it.startOffset }
        if (ranges.zipWithNext().any { (later, earlier) -> earlier.endOffset > later.startOffset }) return null
        edits[document] = ranges
    }
    return edits.takeIf { selected in it[origin].orEmpty() }
}

private fun matchesTag(
    project: Project,
    doc: Document,
    range: TextRange,
    name: String,
): Boolean {
    if (range.endOffset > doc.textLength) return false
    val raw = doc.getText(range)
    if (raw == name) return true
    if ('\\' !in raw) return false
    // An escaped registration must span the entire literal interior and still decode to the old name.
    val manager = PsiDocumentManager.getInstance(project)
    if (!manager.isCommitted(doc)) return false
    val element = manager.getPsiFile(doc)?.findElementAt(range.startOffset) ?: return false
    val literal = PsiTreeUtil.getParentOfType(element, JSLiteralExpression::class.java, false) ?: return false
    return literal.textRange.startOffset + 1 == range.startOffset &&
        literal.textRange.endOffset - 1 == range.endOffset && literal.stringValue == name
}

private val customName = Regex("[a-z][a-z0-9._-]*-[a-z0-9._-]*")
private val reservedNames =
    setOf(
        "annotation-xml",
        "color-profile",
        "font-face",
        "font-face-src",
        "font-face-uri",
        "font-face-format",
        "font-face-name",
        "missing-glyph",
    )

internal fun validTagName(name: String) = customName.matches(name) && name !in reservedNames
