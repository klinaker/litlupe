package io.github.litlupe

import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo
import com.intellij.openapi.command.CommandProcessor
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.platform.lsp.api.LspClient
import com.intellij.platform.lsp.api.LspClientDescriptor
import com.intellij.platform.lsp.api.LspIntegrationProvider
import com.intellij.platform.lsp.api.LspServerState
import com.intellij.platform.lsp.api.customization.LspIntentionAction
import com.intellij.psi.PsiFile
import com.intellij.testFramework.PsiTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.eclipse.lsp4j.CodeAction
import org.eclipse.lsp4j.CreateFile
import org.eclipse.lsp4j.DeleteFile
import org.eclipse.lsp4j.InitializeResult
import org.eclipse.lsp4j.Position
import org.eclipse.lsp4j.Range
import org.eclipse.lsp4j.RenameFile
import org.eclipse.lsp4j.ServerCapabilities
import org.eclipse.lsp4j.TextDocumentEdit
import org.eclipse.lsp4j.TextDocumentIdentifier
import org.eclipse.lsp4j.TextEdit
import org.eclipse.lsp4j.VersionedTextDocumentIdentifier
import org.eclipse.lsp4j.WorkspaceEdit
import org.eclipse.lsp4j.jsonrpc.messages.Either
import org.eclipse.lsp4j.services.LanguageServer
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import kotlin.io.path.writeText

class LitCodeActionsTest : BasePlatformTestCase() {
    private val originalWidget =
        """
        export class Widget extends HTMLElement {}
        customElements.define("x-widget", Widget);
        """.trimIndent() + "\n"
    private val insertedAccessors = "\n  #numItems: number | undefined;\n"
    private val expectedUpdatedWidget = "// Keep me\n" + originalWidget.replaceFirst("{}", "{$insertedAccessors}")

    private class FakeDescriptor(
        project: Project,
        root: VirtualFile,
        private val filesByUri: Map<String, VirtualFile>,
        private val supported: Set<VirtualFile>,
    ) : LspClientDescriptor(project, "TestLitLupe", root) {
        override fun isSupportedFile(file: VirtualFile): Boolean = file in supported

        override fun findFileByUri(fileUri: String): VirtualFile? = filesByUri[fileUri]
    }

    private class FakeLspClient(
        override val project: Project,
        override val descriptor: LspClientDescriptor,
        private val versions: MutableMap<Document, Int> = mutableMapOf(),
    ) : LspClient {
        override val providerClass: Class<out LspIntegrationProvider> = LitIntegrationProvider::class.java
        override val state: LspServerState = LspServerState.Running
        override val initializeResult: InitializeResult = InitializeResult(ServerCapabilities())

        override fun sendNotification(lsp4jSender: (LanguageServer) -> Unit) = Unit

        override suspend fun <T> sendRequest(lsp4jSender: (LanguageServer) -> CompletableFuture<T>): T? = null

        override fun <T> sendRequestSync(
            timeoutMs: Int,
            lsp4jSender: (LanguageServer) -> CompletableFuture<T>,
        ): T? = null

        override fun getDocumentIdentifier(file: VirtualFile): TextDocumentIdentifier =
            TextDocumentIdentifier(descriptor.getFileUri(file))

        override fun getDocumentVersion(document: Document): Int = versions[document] ?: 0
    }

    private fun codeAction(edit: WorkspaceEdit): CodeAction =
        CodeAction("Add getter and setter 'numItems: number' to Widget").apply {
            this.edit = edit
        }

    private fun versionedEdit(
        uri: String,
        version: Int?,
        line: Int,
        character: Int,
        newText: String = insertedAccessors,
    ): TextDocumentEdit =
        TextDocumentEdit(
            VersionedTextDocumentIdentifier(uri, version),
            listOf(TextEdit(Range(Position(line, character), Position(line, character)), newText)),
        )

    private fun workspaceEdit(vararg edits: TextDocumentEdit): WorkspaceEdit =
        WorkspaceEdit(edits.map { Either.forLeft(it) })

    private fun prepend(
        document: Document,
        text: String,
    ) {
        WriteCommandAction.runWriteCommandAction(project) {
            document.insertString(0, text)
        }
    }

    private fun invokeAsCommand(
        action: LspIntentionAction,
        psiFile: PsiFile,
    ) {
        CommandProcessor.getInstance().executeCommand(
            project,
            { action.invoke(project, myFixture.editor, psiFile) },
            action.text,
            null,
        )
    }

    fun testDescriptorInstallsLitCodeActionsSupport() {
        val app = myFixture.addFileToProject("app.ts", "")
        val root = Path.of("/repo")
        val descriptor =
            LitLspClientDescriptor(
                project = project,
                root = app.virtualFile.parent,
                installation = Installation(root, root.resolve("cli.js"), "1.0.0", "^24 || ^26"),
            )
        assertSame(LitCodeActionsSupport, descriptor.lspCustomization.codeActionsCustomizer)
    }

    fun testRejectsNullVersionEditTargetingUnsavedCrossServerDocument() {
        val app = myFixture.addFileToProject("app.ts", "import './nested/widget';\n")
        val widget = myFixture.addFileToProject("nested/widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val widgetDoc = widget.fileDocument
        prepend(widgetDoc, "// Keep me\n")
        assertTrue(FileDocumentManager.getInstance().isDocumentUnsaved(widgetDoc))

        val widgetUri = "file:///repo/nested/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile),
            )
        val client = FakeLspClient(project, descriptor)
        val action = codeAction(workspaceEdit(versionedEdit(widgetUri, version = null, line = 0, character = 41)))

        assertNull(LitCodeActionsSupport.createQuickFix(client, action))
        assertNull(LitCodeActionsSupport.createIntentionAction(client, action))
        assertEquals("// Keep me\n$originalWidget", widgetDoc.text)
    }

    // Canary confirming the upstream default still accepts and misplaces null-version edits on unsaved buffers.
    fun testPlatformDefaultMisplacesNullVersionEdit() {
        val app = myFixture.addFileToProject("app.ts", "import './nested/widget';\n")
        val widget = myFixture.addFileToProject("nested/widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val widgetDoc = widget.fileDocument
        prepend(widgetDoc, "// Keep me\n")

        val widgetUri = "file:///repo/nested/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile),
            )
        val client = FakeLspClient(project, descriptor)
        val action = codeAction(workspaceEdit(versionedEdit(widgetUri, version = null, line = 0, character = 41)))

        val unguarded = LspIntentionAction(client, action)
        assertTrue(unguarded.isAvailable(project, myFixture.editor, app))
        invokeAsCommand(unguarded, app)
        assertEquals("// Keep me$insertedAccessors\n$originalWidget", widgetDoc.text)
    }

    fun testAllowsNullVersionEditOnceTargetIsSaved() {
        val app = myFixture.addFileToProject("app.ts", "import './nested/widget';\n")
        val widget = myFixture.addFileToProject("nested/widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val widgetDoc = widget.fileDocument
        prepend(widgetDoc, "// Keep me\n")
        FileDocumentManager.getInstance().saveDocument(widgetDoc)
        assertFalse(FileDocumentManager.getInstance().isDocumentUnsaved(widgetDoc))

        val widgetUri = "file:///repo/nested/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile),
            )
        val client = FakeLspClient(project, descriptor)
        val action = codeAction(workspaceEdit(versionedEdit(widgetUri, version = null, line = 1, character = 41)))

        val guarded = LitCodeActionsSupport.createQuickFix(client, action)
        assertNotNull(guarded)
        assertTrue(guarded!!.isAvailable(project, myFixture.editor, app))
        invokeAsCommand(guarded, app)
        assertEquals(expectedUpdatedWidget, widgetDoc.text)
    }

    fun testRejectsNullVersionEditEvenForSupportedUnsavedFile() {
        val app = myFixture.addFileToProject("app.ts", "import './widget';\n")
        val widget = myFixture.addFileToProject("widget.ts", originalWidget)
        val widgetDoc = widget.fileDocument
        prepend(widgetDoc, "// Unopened unsaved\n")
        assertTrue(FileDocumentManager.getInstance().isDocumentUnsaved(widgetDoc))

        val widgetUri = "file:///repo/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile, widget.virtualFile),
            )
        val client = FakeLspClient(project, descriptor)
        val action = codeAction(workspaceEdit(versionedEdit(widgetUri, version = null, line = 0, character = 41)))

        assertNull(LitCodeActionsSupport.createQuickFix(client, action))
    }

    fun testVersionedEditRequiresMatchingVersionOnUnsavedDocument() {
        val app = myFixture.addFileToProject("app.ts", "import './widget';\n")
        val widget = myFixture.addFileToProject("widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val widgetDoc = widget.fileDocument
        prepend(widgetDoc, "// Keep me\n")

        val widgetUri = "file:///repo/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile, widget.virtualFile),
            )
        val client = FakeLspClient(project, descriptor, mutableMapOf(widgetDoc to 8))
        val stale = codeAction(workspaceEdit(versionedEdit(widgetUri, version = 7, line = 1, character = 41)))
        assertNull(LitCodeActionsSupport.createQuickFix(client, stale))

        val matching = codeAction(workspaceEdit(versionedEdit(widgetUri, version = 8, line = 1, character = 41)))
        val guarded = LitCodeActionsSupport.createQuickFix(client, matching)
        assertNotNull(guarded)
        assertTrue(guarded!!.isAvailable(project, myFixture.editor, app))
        invokeAsCommand(guarded, app)
        assertEquals(expectedUpdatedWidget, widgetDoc.text)
    }

    fun testRejectsActionWhoseTargetChangesBetweenAvailabilityAndInvoke() {
        val app = myFixture.addFileToProject("app.ts", "import './nested/widget';\n")
        val widget = myFixture.addFileToProject("nested/widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val appDoc = app.fileDocument
        val widgetDoc = widget.fileDocument
        FileDocumentManager.getInstance().saveAllDocuments()

        val appUri = "file:///repo/app.ts"
        val widgetUri = "file:///repo/nested/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(appUri to app.virtualFile, widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile),
            )
        val versions = mutableMapOf(appDoc to 3)
        val client = FakeLspClient(project, descriptor, versions)
        val multiFile =
            codeAction(
                workspaceEdit(
                    versionedEdit(appUri, version = 3, line = 0, character = 0, newText = "// app\n"),
                    versionedEdit(widgetUri, version = null, line = 0, character = 41),
                ),
            )
        val guarded = LitCodeActionsSupport.createQuickFix(client, multiFile)!!
        // Populate LspIntentionAction's internal uriToDocumentMap cache while both targets are still clean.
        assertTrue(guarded.isAvailable(project, myFixture.editor, app))

        // Mutate the cross-server target after isAvailable() succeeded.
        prepend(widgetDoc, "// Late edit\n")
        assertFalse(guarded.isAvailable(project, myFixture.editor, app))
        assertEquals(IntentionPreviewInfo.EMPTY, guarded.generatePreview(project, myFixture.editor, app))
        invokeAsCommand(guarded, app)
        // Exercise the final invoke(VirtualFile?) entry point directly so applyWorkspaceEdit() is also verified.
        CommandProcessor.getInstance().executeCommand(
            project,
            { guarded.invoke(app.virtualFile) },
            guarded.text,
            null,
        )
        // Neither file may be modified.
        assertEquals("import './nested/widget';\n", appDoc.text)
        assertEquals("// Late edit\n$originalWidget", widgetDoc.text)
    }

    fun testRejectsMixedEditsResourceOperationsAndUnsavedUnversionedChanges() {
        val app = myFixture.addFileToProject("app.ts", "import './nested/widget';\n")
        val widget = myFixture.addFileToProject("nested/widget.ts", originalWidget)
        myFixture.openFileInEditor(app.virtualFile)
        val appDoc = app.fileDocument
        val widgetDoc = widget.fileDocument
        prepend(appDoc, "// App edit\n")
        prepend(widgetDoc, "// Widget edit\n")

        val appUri = "file:///repo/app.ts"
        val widgetUri = "file:///repo/nested/widget.ts"
        val descriptor =
            FakeDescriptor(
                project = project,
                root = app.virtualFile.parent,
                filesByUri = mapOf(appUri to app.virtualFile, widgetUri to widget.virtualFile),
                supported = setOf(app.virtualFile),
            )
        val client = FakeLspClient(project, descriptor, mutableMapOf(appDoc to 1))
        val textEdit = TextEdit(Range(Position(0, 0), Position(0, 0)), "// inserted\n")

        val mixed =
            WorkspaceEdit().apply {
                changes = mapOf(appUri to listOf(textEdit))
                documentChanges = listOf(Either.forLeft(versionedEdit(appUri, version = 1, line = 0, character = 0)))
            }
        assertNull(LitCodeActionsSupport.createQuickFix(client, codeAction(mixed)))

        val resourceOps =
            listOf(
                DeleteFile(widgetUri),
                CreateFile("file:///repo/new.ts"),
                RenameFile(widgetUri, "file:///repo/moved.ts"),
            )
        for (op in resourceOps) {
            val resourceEdit = WorkspaceEdit(listOf(Either.forRight(op)))
            assertNull(LitCodeActionsSupport.createQuickFix(client, codeAction(resourceEdit)))
        }

        val unsavedCrossServerChanges = WorkspaceEdit(mapOf(widgetUri to listOf(textEdit)))
        assertNull(LitCodeActionsSupport.createQuickFix(client, codeAction(unsavedCrossServerChanges)))

        val unsavedOwnServerChanges = WorkspaceEdit(mapOf(appUri to listOf(textEdit)))
        assertNull(LitCodeActionsSupport.createQuickFix(client, codeAction(unsavedOwnServerChanges)))

        FileDocumentManager.getInstance().saveDocument(appDoc)
        assertNotNull(LitCodeActionsSupport.createQuickFix(client, codeAction(unsavedOwnServerChanges)))
    }

    fun testRejectsNullVersionEditThroughSymlinkAndDuplicatePhysicalTargets() {
        val dir = Files.createTempDirectory("litlupe-symlink-action-")
        val localFs = LocalFileSystem.getInstance()
        val nested = Files.createDirectories(dir.resolve("nested"))
        val realPath = nested.resolve("widget.ts").apply { writeText(originalWidget) }
        val linkPath = dir.resolve("linked.ts")
        Files.createSymbolicLink(linkPath, realPath)
        val rootVf = localFs.refreshAndFindFileByNioFile(dir)!!
        val realVf = localFs.refreshAndFindFileByNioFile(realPath)!!
        val linkVf = localFs.refreshAndFindFileByNioFile(linkPath)!!
        PsiTestUtil.addContentRoot(module, rootVf)
        try {
            val realDoc = FileDocumentManager.getInstance().getDocument(realVf)!!
            val linkDoc = FileDocumentManager.getInstance().getDocument(linkVf)!!
            prepend(realDoc, "// Unsaved real file\n")
            assertTrue(FileDocumentManager.getInstance().isDocumentUnsaved(realDoc))
            assertFalse(FileDocumentManager.getInstance().isDocumentUnsaved(linkDoc))

            val realUri = realPath.toUri().toString()
            val linkUri = linkPath.toUri().toString()
            val descriptor =
                FakeDescriptor(
                    project = project,
                    root = rootVf,
                    filesByUri = mapOf(realUri to realVf, linkUri to linkVf),
                    supported = setOf(linkVf),
                )
            val client = FakeLspClient(project, descriptor)
            val action = codeAction(workspaceEdit(versionedEdit(linkUri, version = null, line = 0, character = 41)))

            assertNull(LitCodeActionsSupport.createQuickFix(client, action))

            FileDocumentManager.getInstance().saveDocument(realDoc)
            assertNotNull(LitCodeActionsSupport.createQuickFix(client, action))

            // Editing both the symlink and its real path in one WorkspaceEdit must be rejected.
            val duplicate =
                codeAction(
                    workspaceEdit(
                        versionedEdit(realUri, version = null, line = 0, character = 41),
                        versionedEdit(linkUri, version = null, line = 0, character = 41),
                    ),
                )
            assertNull(LitCodeActionsSupport.createQuickFix(client, duplicate))
        } finally {
            FileDocumentManager.getInstance().saveAllDocuments()
            PsiTestUtil.removeContentEntry(module, rootVf)
            dir.toFile().deleteRecursively()
            VfsUtil.markDirtyAndRefresh(false, true, true, rootVf)
        }
    }
}
