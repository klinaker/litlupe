package io.github.litlupe

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.platform.lsp.api.LspClient
import com.intellij.platform.lsp.api.LspIntegrationProvider
import com.intellij.platform.lsp.api.lsWidget.LspClientWidgetItem

internal const val LITLUPE_CONFIGURATION_SECTION = "litlupe"

private val SCRIPT_EXTENSIONS = setOf("ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs")

internal fun VirtualFile.isTypeScriptOrJavaScript(): Boolean {
    val extension = extension?.lowercase() ?: return false
    return extension in SCRIPT_EXTENSIONS
}

/**
 * Adds a Lit language server for TypeScript and JavaScript files.
 * The JavaScript plugin keeps ordinary TypeScript highlighting.
 */
class LitIntegrationProvider : LspIntegrationProvider {
    override fun fileOpened(
        project: Project,
        file: VirtualFile,
        clientStarter: LspIntegrationProvider.LspClientStarter,
    ) {
        if (!file.isTypeScriptOrJavaScript()) return
        project.service<Projects>().start(file) { clientStarter.ensureClientStarted(it) }
    }

    override fun createWidgetItem(
        lspClient: LspClient,
        currentFile: VirtualFile?,
    ): LspClientWidgetItem =
        LspClientWidgetItem(
            lspClient,
            currentFile,
            settingsPageClass = LitLupeConfigurable::class.java,
        )
}
