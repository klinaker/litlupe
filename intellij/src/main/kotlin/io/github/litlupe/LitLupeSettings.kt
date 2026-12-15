package io.github.litlupe

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.components.StoragePathMacros
import com.intellij.openapi.project.Project
import com.intellij.platform.lsp.api.LspClientManager
import org.eclipse.lsp4j.DidChangeConfigurationParams

@Service(Service.Level.PROJECT)
@State(name = "LitLupe", storages = [Storage(StoragePathMacros.WORKSPACE_FILE)])
class LitLupeSettings(
    private val project: Project,
) : PersistentStateComponent<LitLupeSettings.State> {
    @Volatile var model = State()

    override fun getState() = model

    override fun loadState(state: State) {
        model = state
    }

    data class State(
        var enabled: Boolean = true,
        var injection: Boolean = true,
        var overrides: MutableMap<String, String> = linkedMapOf(),
    ) {
        fun toLspConfig(): Map<String, Any> {
            val result = mutableMapOf<String, Any>()
            val rules = mutableMapOf<String, String>()
            for ((key, value) in overrides) {
                when {
                    key.startsWith("no-") -> rules[key] = value
                    key.endsWith("ImportDepth") -> value.toIntOrNull()?.let { result[key] = it }
                    key in lists -> result[key] = value.split(',').map(String::trim).filter(String::isNotEmpty)
                    else -> result[key] = value.toBooleanStrictOrNull() ?: value
                }
            }
            if (rules.isNotEmpty()) result["rules"] = rules
            return result
        }
    }

    fun toLspConfig() = model.toLspConfig()

    fun pushToLanguageServer() {
        val settings = toLspConfig()
        ApplicationManager.getApplication().executeOnPooledThread {
            if (project.isDisposed) return@executeOnPooledThread
            for (client in LspClientManager.getInstance(project).getClients(LitIntegrationProvider::class.java)) {
                client.sendNotification { server ->
                    server.workspaceService.didChangeConfiguration(
                        DidChangeConfigurationParams(mapOf(LITLUPE_CONFIGURATION_SECTION to settings)),
                    )
                }
            }
        }
    }

    companion object {
        val lists =
            listOf(
                "htmlTemplateTags",
                "cssTemplateTags",
                "globalTags",
                "globalAttributes",
                "globalEvents",
                "customHtmlData",
            )
    }
}
