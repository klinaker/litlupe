package io.github.litlupe

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.options.ConfigurationException
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.dsl.builder.AlignX
import com.intellij.ui.dsl.builder.Panel
import com.intellij.ui.dsl.builder.columns
import com.intellij.ui.dsl.builder.panel
import java.awt.BorderLayout
import javax.swing.JCheckBox
import javax.swing.JComponent
import javax.swing.JPanel

class LitLupeConfigurable(
    private val project: Project,
) : Configurable {
    private val settings = project.service<LitLupeSettings>()
    private val projects = project.service<Projects>()
    private val enabled = JCheckBox("Start automatically in trusted projects with a tsconfig.json or jsconfig.json")
    private val injection = JCheckBox("Enable LitLupe template injection")
    private val fields = linkedMapOf<String, Field>()
    private val expandedEffectiveSettings = mutableSetOf<String>()
    private var statusContainer: JPanel? = null
    private var unsubscribeStatus: (() -> Unit)? = null

    private class Field(
        val get: () -> String?,
        val set: (String?) -> Unit,
    )

    override fun getDisplayName() = "LitLupe"

    override fun createComponent(): JComponent {
        fields.clear()
        unsubscribeStatus?.invoke()
        val container = JPanel(BorderLayout())
        statusContainer = container
        rebuildStatusSection()
        unsubscribeStatus =
            projects.addStatusListener {
                ApplicationManager.getApplication().invokeLater({
                    if (statusContainer === container && !project.isDisposed) rebuildStatusSection()
                }, ModalityState.any())
            }
        val statuses = projects.statuses.values.sortedBy { it.project }
        val result =
            panel {
                row { cell(enabled) }
                row { cell(injection) }
                group("Language servers") {
                    row { cell(container).align(AlignX.FILL) }
                    row {
                        button("Restart") { projects.restart() }
                        button("Reset all overrides") { fields.values.forEach { field -> field.set(null) } }
                    }
                }
                group("Local overrides") {
                    localOverrides()
                }
                collapsibleGroup("Rule severities") {
                    val rules =
                        statuses.flatMap { it.defaults.keys } +
                            settings.model.overrides.keys
                                .filter { it.startsWith("no-") }
                    if (rules.isEmpty()) {
                        row {
                            comment(
                                "Open a project with a running LitLupe server to load its rules.",
                            )
                        }
                    }
                    for (rule in rules.toSortedSet()) {
                        choice(
                            rule,
                            listOf("off", "warn", "error"),
                            statuses.mapNotNull { it.defaults[rule] }.distinct().joinToString(),
                        )
                    }
                }
            }
        reset()
        return result
    }

    private fun Panel.localOverrides() {
        row { comment("Inherit uses the project configuration. Applying changes leaves shared files untouched.") }
        choice("compilerBackend", listOf("automatic", "typescript6"))
        for (key in listOf("strict", "disable", "dontShowSuggestions", "dontSuggestConfigChanges")) {
            choice(key, listOf("true", "false"))
        }
        choice("logging", listOf("off", "error", "warn", "debug", "verbose"))
        choice("securitySystem", listOf("off", "ClosureSafeTypes"))
        row { comment("Use -1 for unlimited depth. Separate tags, globals and HTML data paths with commas.") }
        for (key in listOf("maxProjectImportDepth", "maxNodeModuleImportDepth") + LitLupeSettings.lists) {
            row(key) {
                val override = checkBox("Override").component
                val input = textField().columns(22).component
                input.isEnabled = false
                override.addChangeListener { input.isEnabled = override.isSelected }
                fields[key] =
                    Field({ input.text.takeIf { override.isSelected } }, {
                        override.isSelected = it != null
                        input.text = it.orEmpty()
                    })
            }
        }
    }

    private fun Panel.choice(
        key: String,
        options: List<String>,
        default: String = "",
    ) {
        row(key) {
            val input = comboBox(listOf("Inherit") + options).component
            if (default.isNotEmpty()) label("Default $default")
            fields[key] =
                Field(
                    { input.selectedItem?.toString()?.takeUnless { it == "Inherit" } },
                    { input.selectedItem = it ?: "Inherit" },
                )
        }
    }

    private fun values() =
        LitLupeSettings.State(
            enabled.isSelected,
            injection.isSelected,
            fields.mapNotNull { (key, field) -> field.get()?.let { key to it } }.toMap(linkedMapOf()),
        )

    override fun isModified() = values() != settings.model

    override fun apply() {
        val next = values()
        for ((key, value) in next.overrides) {
            if (key.endsWith("ImportDepth") && value.toIntOrNull()?.let { it >= -1 } != true) {
                throw ConfigurationException("$key must be an integer of -1 or higher.")
            }
        }
        val restart = settings.model.enabled != next.enabled
        settings.model = next
        if (restart) projects.restart() else settings.pushToLanguageServer()
    }

    override fun reset() {
        enabled.isSelected = settings.model.enabled
        injection.isSelected = settings.model.injection
        fields.forEach { (key, field) -> field.set(settings.model.overrides[key]) }
    }

    override fun disposeUIResources() {
        unsubscribeStatus?.invoke()
        unsubscribeStatus = null
        statusContainer = null
        super.disposeUIResources()
    }

    private fun rebuildStatusSection() {
        val container = statusContainer ?: return
        val basePath = project.basePath
        val clients = projects.clients()
        val groups = groupStatusesByInstallation(clients.keys, projects.statuses.values)
        val content =
            panel {
                groups.forEachIndexed { index, (installation, statuses) ->
                    if (index > 0) separator()
                    if (installation != null) {
                        val script = installation.script.toString()
                        row {
                            label(
                                "LitLupe ${installation.version}  ·  Node ${clients[installation]?.node ?: "pending"}",
                            )
                        }
                        row {
                            label(displayPath(script, basePath)).applyToComponent { toolTipText = script }
                        }
                        indent { projectStatuses(statuses, basePath) }
                    } else {
                        row { label("Other projects") }
                        indent { projectStatuses(statuses, basePath) }
                    }
                }
            }
        container.removeAll()
        container.add(content, BorderLayout.CENTER)
        container.revalidate()
        container.repaint()
    }

    private fun Panel.projectStatuses(
        statuses: List<ProjectStatus>,
        basePath: String?,
    ) {
        for (status in statuses) {
            row {
                label("${displayPath(status.project, basePath)}  ·  ${status.backend ?: "starting"}")
                    .applyToComponent { toolTipText = status.project }
            }
            status.file?.let { path ->
                row {
                    val config = label(displayPath(path, basePath)).applyToComponent { toolTipText = path }
                    config.component.labelFor =
                        button("Open") {
                            LocalFileSystem.getInstance().findFileByPath(path)?.let { file ->
                                OpenFileDescriptor(project, file).navigate(true)
                            }
                        }.component
                }
            }
            val group =
                collapsibleGroup("Effective settings") {
                    status.settings.forEach { (key, value) ->
                        if (key != "rules") row(key) { label(formatEffectiveSettingValue(value)) }
                    }
                }
            group.expanded = status.project in expandedEffectiveSettings
            group.addExpandedListener { expanded ->
                if (expanded) {
                    expandedEffectiveSettings.add(status.project)
                } else {
                    expandedEffectiveSettings.remove(status.project)
                }
            }
        }
    }
}

/**
 * Pairs each installation (sorted by root) with the project statuses its server reported, sorted by project path.
 * Statuses without a known installation come last, under `null`.
 */
internal fun groupStatusesByInstallation(
    installations: Collection<Installation>,
    statuses: Collection<ProjectStatus>,
): List<Pair<Installation?, List<ProjectStatus>>> {
    val byOwner = statuses.sortedBy { it.project }.groupBy { status -> status.owner?.takeIf { it in installations } }
    return installations.sortedBy { it.root }.map { it to byOwner[it].orEmpty() } +
        listOfNotNull(byOwner[null]?.let { null to it })
}

internal fun formatEffectiveSettingValue(
    value: Any?,
    nested: Boolean = false,
): String =
    when (value) {
        is Double, is Float -> {
            val number = (value as Number).toDouble()
            if (number.isFinite() && number % 1.0 == 0.0) number.toLong().toString() else value.toString()
        }

        is Collection<*> -> {
            value
                .joinToString { formatEffectiveSettingValue(it, nested = true) }
                .let { if (nested) "[$it]" else it }
        }

        is Map<*, *> -> {
            value.entries
                .joinToString { (key, item) ->
                    "$key: ${formatEffectiveSettingValue(item, nested = true)}"
                }.let { if (nested) "{$it}" else it }
        }

        else -> {
            value.toString()
        }
    }

internal fun displayPath(
    path: String,
    basePath: String?,
    maxLength: Int = 56,
): String {
    val base = basePath?.trimEnd('/')
    val relative = if (base.isNullOrEmpty()) path else path.removePrefix("$base/")
    return StringUtil.shortenPathWithEllipsis(relative, maxLength)
}
