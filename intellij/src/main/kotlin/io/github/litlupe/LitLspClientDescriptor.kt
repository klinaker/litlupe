package io.github.litlupe

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.ide.trustedProjects.TrustedProjects
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.platform.lsp.api.Lsp4jClient
import com.intellij.platform.lsp.api.LspClientDescriptor
import com.intellij.platform.lsp.api.LspServerNotificationsHandler
import com.intellij.platform.lsp.api.customization.LspCustomization
import com.intellij.platform.lsp.api.customization.LspDiagnosticsSupport
import com.intellij.xml.util.XmlStringUtil
import org.eclipse.lsp4j.ClientCapabilities
import org.eclipse.lsp4j.ConfigurationItem
import org.eclipse.lsp4j.Diagnostic
import org.eclipse.lsp4j.services.LanguageServer

internal object LitDiagnosticsSupport : LspDiagnosticsSupport() {
    override fun getTooltip(diagnostic: Diagnostic): String =
        XmlStringUtil.wrapInHtml(XmlStringUtil.escapeString(getMessage(diagnostic)))
}

internal class LitLspClientDescriptor(
    project: Project,
    root: VirtualFile,
    val installation: Installation,
) : LspClientDescriptor(project, "LitLupe", root) {
    @Volatile var node: String? = null
        private set

    override fun isSupportedFile(file: VirtualFile) = project.service<Projects>().owner(file) == installation

    override val lspCustomization =
        object : LspCustomization() {
            override val diagnosticsCustomizer = LitDiagnosticsSupport
            override val completionCustomizer = LitCompletionSupport
            override val codeActionsCustomizer = LitCodeActionsSupport
        }

    override fun createCommandLine(): GeneralCommandLine {
        check(TrustedProjects.isProjectTrusted(project) && project.service<LitLupeSettings>().model.enabled)
        val executable =
            runCatching { nodeExecutable(project, installation) }
                .onFailure { project.service<Projects>().warn(it) }
                .getOrThrow()
        node = executable
        return GeneralCommandLine(executable, installation.script.toString(), "--stdio")
            .withWorkDirectory(installation.root.toFile())
    }

    override val clientCapabilities: ClientCapabilities
        get() =
            super.clientCapabilities.apply {
                // Older bridges inherited IDEA's documentChanges capability but only handled changes for rename.
                // IDEA's completion renderer does not catch LSP errors on in-flight resolve requests after edits.
                experimental =
                    mapOf(
                        "litlupe" to 1,
                        "litlupeRenameDocumentChanges" to true,
                        "litlupeStaleResolveReturnsItem" to true,
                    )
                // Delegate watched files to the server, including dotfiles outside IDE indexing.
                workspace?.didChangeWatchedFiles = null
            }

    override val lsp4jServerClass: Class<out LanguageServer>
        get() = LitLsp4jServer::class.java

    override fun createLsp4jClient(handler: LspServerNotificationsHandler): Lsp4jClient =
        LitLsp4jClient(
            project = project,
            installation = installation,
            handler = handler,
        )

    override fun createInitializationOptions(): Any = project.service<LitLupeSettings>().toLspConfig()

    override fun getWorkspaceConfiguration(item: ConfigurationItem): Any? {
        if (item.section == LITLUPE_CONFIGURATION_SECTION) {
            return project.service<LitLupeSettings>().toLspConfig()
        }
        return super.getWorkspaceConfiguration(item)
    }
}
