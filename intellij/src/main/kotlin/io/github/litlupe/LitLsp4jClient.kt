package io.github.litlupe

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.platform.lsp.api.Lsp4jClient
import com.intellij.platform.lsp.api.LspServerNotificationsHandler
import org.eclipse.lsp4j.jsonrpc.services.JsonNotification

class CompilerBackendFallbackParams {
    var configFile: String = ""
    var reason: String = ""
}

internal class ProjectStatus {
    var version = 0
    var project = ""
    var file: String? = null
    var backend: String? = null
    var settings = emptyMap<String, Any>()
    var defaults = emptyMap<String, String>()

    /** The installation whose server reported this status. Set locally; transient so Gson never serializes it. */
    @Transient var owner: Installation? = null
}

internal class LitLsp4jClient(
    private val project: Project,
    private val installation: Installation,
    handler: LspServerNotificationsHandler,
) : Lsp4jClient(handler) {
    @JsonNotification("litlupe/project")
    fun status(params: ProjectStatus) {
        if (params.version == 1 && params.project.isNotBlank()) {
            params.owner = installation
            project.service<Projects>().updateStatus(params)
        }
    }

    @JsonNotification("litlupe/compilerBackendFallback")
    fun compilerBackendFallback(params: CompilerBackendFallbackParams) {
        project.service<Projects>().showFallback(params)
    }

    @JsonNotification("litlupe/tracingStatus")
    fun tracingStatus(params: TracingStatusParams) {
        project.service<Projects>().tracing.onStatus(params)
    }
}
