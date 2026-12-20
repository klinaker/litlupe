package io.github.litlupe

import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.platform.lsp.api.LspClient
import com.intellij.platform.lsp.api.customization.LspCodeActionsSupport
import com.intellij.platform.lsp.api.customization.LspIntentionAction
import com.intellij.psi.PsiFile
import org.eclipse.lsp4j.CodeAction
import org.eclipse.lsp4j.WorkspaceEdit
import java.nio.file.Path

internal object LitCodeActionsSupport : LspCodeActionsSupport() {
    override fun createQuickFix(
        lspClient: LspClient,
        codeAction: CodeAction,
    ): LspIntentionAction? = createGuardedAction(lspClient, codeAction)

    override fun createIntentionAction(
        lspClient: LspClient,
        codeAction: CodeAction,
    ): LspIntentionAction? = createGuardedAction(lspClient, codeAction)

    private fun createGuardedAction(
        lspClient: LspClient,
        codeAction: CodeAction,
    ): LspIntentionAction? {
        val edit = codeAction.edit ?: return LitIntentionAction(lspClient, codeAction, targets = null)
        val targets =
            ReadAction.computeBlocking<List<EditTarget>?, RuntimeException> {
                snapshotEditTargets(lspClient, edit)
            } ?: return null
        return LitIntentionAction(lspClient, codeAction, targets)
    }
}

internal class LitIntentionAction(
    lspClient: LspClient,
    codeAction: CodeAction,
    private val targets: List<EditTarget>?,
) : LspIntentionAction(lspClient, codeAction) {
    override fun isAvailable(
        project: Project,
        editor: Editor,
        psiFile: PsiFile,
    ): Boolean = validTargets() && super.isAvailable(project, editor, psiFile)

    override fun generatePreview(
        project: Project,
        editor: Editor,
        nonPhysicalPsiFile: PsiFile,
    ): IntentionPreviewInfo =
        if (validTargets()) {
            super.generatePreview(project, editor, nonPhysicalPsiFile)
        } else {
            IntentionPreviewInfo.EMPTY
        }

    // Re-check before super.invoke so stale actions skip writable-file prompts and follow-up commands.
    override fun invoke(
        project: Project,
        editor: Editor,
        psiFile: PsiFile,
    ) {
        if (!validTargets()) return
        super.invoke(project, editor, psiFile)
    }

    override fun applyWorkspaceEdit(
        workspaceEdit: WorkspaceEdit,
        uriToDocumentMap: Map<String, Document>,
    ) {
        val valid =
            if (targets != null) {
                isStillValid(lspClient, targets)
            } else {
                snapshotEditTargets(lspClient, workspaceEdit) != null
            }
        if (!valid) return
        super.applyWorkspaceEdit(workspaceEdit, uriToDocumentMap)
    }

    private fun validTargets(): Boolean = targets == null || isStillValid(lspClient, targets)
}

internal data class EditTarget(
    val file: VirtualFile,
    val document: Document,
    val version: Int?,
    val modificationStamp: Long,
)

private class EditValidator(
    private val lspClient: LspClient,
) {
    private val manager = FileDocumentManager.getInstance()
    private val index = ProjectFileIndex.getInstance(lspClient.project)
    private val unsavedDocuments: Array<Document> by lazy { manager.unsavedDocuments }
    private val unsavedRealPaths: List<Pair<Path, Document>> by lazy {
        unsavedDocuments.mapNotNull { doc ->
            manager.getFile(doc)?.realPathOrNull()?.let { it to doc }
        }
    }

    fun resolve(
        uri: String,
        version: Int?,
        seenFiles: MutableSet<Any>,
    ): EditTarget? {
        val file = lspClient.descriptor.findFileByUri(uri) ?: return null
        if (!index.isInContent(file)) return null
        val document = manager.getDocument(file) ?: return null
        val identity: Any = file.realPathOrNull() ?: file
        if (!seenFiles.add(identity)) return null
        if (!matchesState(file, document, version)) return null
        return EditTarget(file, document, version, document.modificationStamp)
    }

    fun isStillValid(target: EditTarget): Boolean =
        target.file.isValid &&
            target.document.modificationStamp == target.modificationStamp &&
            matchesState(target.file, target.document, target.version)

    private fun matchesState(
        file: VirtualFile,
        document: Document,
        version: Int?,
    ): Boolean {
        if (version != null) return lspClient.getDocumentVersion(document) == version
        return !manager.isDocumentUnsaved(document) && !hasUnsavedAlias(file, document)
    }

    private fun hasUnsavedAlias(
        file: VirtualFile,
        document: Document,
    ): Boolean {
        if (unsavedDocuments.isEmpty()) return false
        val real = file.realPathOrNull() ?: return false
        return unsavedRealPaths.any { (path, unsavedDoc) -> unsavedDoc != document && path == real }
    }
}

private fun VirtualFile.realPathOrNull(): Path? =
    if (isInLocalFileSystem) runCatching { toNioPath().toRealPath() }.getOrNull() else null

internal fun snapshotEditTargets(
    lspClient: LspClient,
    edit: WorkspaceEdit,
): List<EditTarget>? {
    if (!edit.changes.isNullOrEmpty() && !edit.documentChanges.isNullOrEmpty()) return null
    val validator = EditValidator(lspClient)
    val targets = mutableListOf<EditTarget>()
    val seenFiles = mutableSetOf<Any>()
    val documentChangesOk =
        edit.documentChanges.orEmpty().all { change ->
            val textEdit = change.left ?: return@all false
            val uri = textEdit.textDocument?.uri ?: return@all false
            validator.resolve(uri, textEdit.textDocument.version, seenFiles)?.also(targets::add) != null
        }
    val changesOk =
        documentChangesOk &&
            edit.changes.orEmpty().keys.all { uri ->
                validator.resolve(uri, null, seenFiles)?.also(targets::add) != null
            }
    return targets.takeIf { changesOk }
}

private fun isStillValid(
    lspClient: LspClient,
    targets: List<EditTarget>,
): Boolean {
    val validator = EditValidator(lspClient)
    return targets.all(validator::isStillValid)
}
