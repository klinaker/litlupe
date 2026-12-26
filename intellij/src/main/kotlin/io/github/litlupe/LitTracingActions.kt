package io.github.litlupe

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.ToggleAction
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import com.intellij.platform.lsp.api.LspClient
import com.intellij.platform.lsp.api.LspClientManager
import com.intellij.platform.lsp.api.LspServerState
import org.eclipse.lsp4j.jsonrpc.services.JsonNotification
import org.eclipse.lsp4j.services.LanguageServer
import java.util.concurrent.atomic.AtomicReference

private const val ROLLING_WINDOW_MS = 60_000L

internal interface LitLsp4jServer : LanguageServer {
    @JsonNotification("litlupe/tracing")
    fun tracing(params: TracingParams)
}

internal class TracingParams(
    val action: String,
    val dir: String? = null,
    val enabled: Boolean? = null,
    val windowMs: Long? = null,
)

internal class TracingStatusParams {
    var action: String = ""
    var active: Boolean = false
    var rolling: Boolean = false
    var dir: String? = null
    var traceFile: String? = null
    var eventCount: Int? = null
    var error: String? = null
}

internal data class TracingState(
    val recording: Boolean = false,
    val rolling: Boolean = false,
)

internal class TracingCoordinator(
    private val project: Project,
) {
    private val state = AtomicReference(TracingState())

    val currentState: TracingState get() = state.get()

    fun reset() {
        state.set(TracingState())
    }

    fun hasRunningServer(): Boolean {
        val running = runningClients().isNotEmpty()
        if (!running) {
            state.set(TracingState())
        }
        return running
    }

    fun send(params: TracingParams): Boolean {
        val clients = runningClients()
        if (clients.isEmpty()) {
            state.set(TracingState())
            notify("No running LitLupe language server for this project.", NotificationType.WARNING)
            return false
        }
        for (client in clients) {
            client.sendNotification { server ->
                (server as? LitLsp4jServer)?.tracing(params)
            }
        }
        return true
    }

    fun onStatus(params: TracingStatusParams) {
        state.set(TracingState(recording = params.active, rolling = params.rolling))
        val error = params.error
        if (!error.isNullOrBlank()) {
            notify("LitLupe tracing error: $error", NotificationType.WARNING)
            return
        }
        val message = formatStatusMessage(params) ?: return
        notify(message, NotificationType.INFORMATION)
    }

    private fun runningClients(): List<LspClient> =
        LspClientManager
            .getInstance(project)
            .getClients(LitIntegrationProvider::class.java)
            .filter { it.state == LspServerState.Running }

    private fun notify(
        message: String,
        type: NotificationType,
    ) {
        ApplicationManager.getApplication().invokeLater {
            if (project.isDisposed) return@invokeLater
            NotificationGroupManager
                .getInstance()
                .getNotificationGroup("LitLupe")
                .createNotification("LitLupe Performance Tracing", StringUtil.escapeXmlEntities(message), type)
                .notify(project)
        }
    }
}

internal fun formatStatusMessage(params: TracingStatusParams): String? =
    when (params.action) {
        "start" -> {
            val dir = params.dir.orEmpty()
            "Performance recording started. Shards: $dir"
        }

        "stop", "dump" -> {
            val traceFile = params.traceFile
            val count = params.eventCount ?: 0
            if (traceFile.isNullOrBlank()) {
                "Performance tracing stopped."
            } else {
                "Performance trace saved ($count events): $traceFile"
            }
        }

        "rolling" -> {
            if (params.rolling) {
                "60-second rolling trace buffer enabled."
            } else {
                "60-second rolling trace buffer disabled."
            }
        }

        else -> {
            null
        }
    }

private fun AnActionEvent.tracing(): TracingCoordinator? = project?.service<Projects>()?.tracing

class LitStartTracingAction : AnAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val coordinator = e.tracing()
        e.presentation.isEnabled = coordinator != null &&
            coordinator.hasRunningServer() &&
            !coordinator.currentState.recording
    }

    override fun actionPerformed(e: AnActionEvent) {
        e.tracing()?.send(TracingParams(action = "start"))
    }
}

class LitStopTracingAction : AnAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val coordinator = e.tracing()
        e.presentation.isEnabled = coordinator != null &&
            coordinator.hasRunningServer() &&
            coordinator.currentState.recording
    }

    override fun actionPerformed(e: AnActionEvent) {
        e.tracing()?.send(TracingParams(action = "stop"))
    }
}

class LitToggleRollingTraceAction : ToggleAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        super.update(e)
        val coordinator = e.tracing()
        e.presentation.isEnabled = coordinator != null && coordinator.hasRunningServer()
    }

    override fun isSelected(e: AnActionEvent): Boolean = e.tracing()?.currentState?.rolling == true

    override fun setSelected(
        e: AnActionEvent,
        state: Boolean,
    ) {
        e.tracing()?.send(
            TracingParams(action = "rolling", enabled = state, windowMs = ROLLING_WINDOW_MS),
        )
    }
}

class LitSaveRollingTraceAction : AnAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val coordinator = e.tracing()
        e.presentation.isEnabled = coordinator != null &&
            coordinator.hasRunningServer() &&
            coordinator.currentState.rolling
    }

    override fun actionPerformed(e: AnActionEvent) {
        e.tracing()?.send(TracingParams(action = "dump"))
    }
}
