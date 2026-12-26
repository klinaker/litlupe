package io.github.litlupe

import com.intellij.ide.plugins.cl.PluginAwareClassLoader
import com.intellij.ide.trustedProjects.TrustedProjects
import com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileCopyEvent
import com.intellij.openapi.vfs.newvfs.events.VFileCreateEvent
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent
import com.intellij.platform.lsp.api.LspClientManager
import java.nio.file.Path
import java.util.Optional
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong

private val installationPaths = listOf("/node_modules", "/$PACKAGE", "/$PACKAGE/lib/cli.js")

private fun String.isDiscoveryPath(structural: Boolean) =
    when (substringAfterLast('/')) {
        "tsconfig.json", "jsconfig.json" -> structural && "/node_modules/" !in this
        "package.json" -> "/node_modules/" !in this || endsWith("/$PACKAGE/package.json")
        "pnpm-lock.yaml", "package-lock.json", "yarn.lock" -> true
        else -> installationPaths.any(::endsWith)
    }

internal fun VFileEvent.affectsDiscovery(inScope: (String) -> Boolean): Boolean {
    fun matches(
        path: String,
        structural: Boolean,
    ) = path.isDiscoveryPath(structural) && inScope(path)

    return when {
        this is VFileMoveEvent -> matches(oldPath, true) || matches(newPath, true)
        this is VFilePropertyChangeEvent && isRename -> matches(oldPath, true) || matches(newPath, true)
        else -> matches(path, this is VFileCreateEvent || this is VFileCopyEvent || this is VFileDeleteEvent)
    }
}

@Service(Service.Level.PROJECT)
internal class Projects(
    private val project: Project,
) : Disposable {
    private val bundle =
        (javaClass.classLoader as? PluginAwareClassLoader)?.pluginDescriptor?.pluginPath?.resolve("server")
    private val cache = ConcurrentHashMap<Path, Optional<Installation>>()
    private val clients = ConcurrentHashMap<Installation, LitLspClientDescriptor>()
    private val warnings = ConcurrentHashMap.newKeySet<String>()
    private val notifiedFallbacks = ConcurrentHashMap.newKeySet<String>()
    private val generation = AtomicLong()
    private val statusStore = ProjectStatusStore()
    val tracing = TracingCoordinator(project)
    val statuses: Map<String, ProjectStatus> get() = statusStore.statuses

    init {
        project.messageBus.connect(this).subscribe(
            VirtualFileManager.VFS_CHANGES,
            object : BulkFileListener {
                override fun after(events: List<VFileEvent>) {
                    if (events.any { it.affectsDiscovery(::inScope) }) restart()
                }

                private fun inScope(path: String): Boolean {
                    val parent = Path.of(path).parent ?: return false
                    return cache.keys.any { it.startsWith(parent) || path.startsWith(project.basePath.orEmpty() + "/") }
                }
            },
        )
        NodeJsInterpreterManager.getInstance(project).addChangeListener({ restart() }, this)
    }

    private fun enabled() =
        !project.isDisposed && project.service<LitLupeSettings>().model.enabled &&
            TrustedProjects.isProjectTrusted(project)

    fun restart() {
        val ticket = generation.incrementAndGet()
        cache.clear()
        clients.clear()
        statusStore.clear()
        tracing.reset()
        ApplicationManager.getApplication().invokeLater {
            if (!project.isDisposed && ticket == generation.get()) {
                LspClientManager.getInstance(project).stopClients(LitIntegrationProvider::class.java)
                if (enabled()) {
                    // IDEA's restart skips nested installations once it sees an ancestor root.
                    val index = ProjectFileIndex.getInstance(project)
                    val files = FileEditorManager.getInstance(project).openFiles
                    startClients(files.filter { it.isTypeScriptOrJavaScript() && index.isInContent(it) }, ticket)
                }
            }
        }
    }

    fun owner(file: VirtualFile): Installation? {
        if (!file.isInLocalFileSystem || !file.isTypeScriptOrJavaScript() || !enabled()) return null
        val directory = file.toNioPath().parent ?: return null
        val cached = cache[directory]
        if (cached != null || ApplicationManager.getApplication().isDispatchThread) return cached?.orElse(null)
        val boundary =
            project.basePath?.let { Path.of(it) }?.takeIf { directory.startsWith(it) }
                ?: ReadAction.computeBlocking<Path?, RuntimeException> {
                    ProjectFileIndex.getInstance(project).getContentRootForFile(file)?.toNioPath()
                } ?: return null
        return cache
            .computeIfAbsent(directory) {
                Optional.ofNullable(runCatching { discover(directory, boundary, bundle) }.onFailure(::warn).getOrNull())
            }.orElse(null)
    }

    private fun descriptorFor(file: VirtualFile): LitLspClientDescriptor? {
        val installation = owner(file) ?: return null
        val root = LocalFileSystem.getInstance().findFileByNioFile(installation.root) ?: return null
        return clients.computeIfAbsent(installation) { LitLspClientDescriptor(project, root, it) }
    }

    fun start(
        file: VirtualFile,
        ready: (LitLspClientDescriptor) -> Unit,
    ) {
        if (!enabled()) return
        val ticket = generation.get()
        if (ApplicationManager.getApplication().isDispatchThread) {
            startClients(listOf(file), ticket)
            return
        }
        val descriptor = descriptorFor(file) ?: return
        if (enabled() && ticket == generation.get()) ready(descriptor)
    }

    private fun startClients(
        files: List<VirtualFile>,
        ticket: Long,
    ) {
        ApplicationManager.getApplication().executeOnPooledThread {
            if (!enabled() || ticket != generation.get()) return@executeOnPooledThread
            val manager = LspClientManager.getInstance(project)
            for (descriptor in files.mapNotNull(::descriptorFor).distinct()) {
                if (!enabled() || ticket != generation.get()) return@executeOnPooledThread
                manager.ensureClientStarted(LitIntegrationProvider::class.java, descriptor)
            }
        }
    }

    fun warn(error: Throwable) {
        val message = error.message ?: error.toString()
        if (!warnings.add(message)) return
        NotificationGroupManager
            .getInstance()
            .getNotificationGroup("LitLupe")
            .createNotification("LitLupe", StringUtil.escapeXmlEntities(message), NotificationType.WARNING)
            .notify(project)
    }

    fun showFallback(params: CompilerBackendFallbackParams) {
        if (params.configFile.isBlank() || !notifiedFallbacks.add(params.configFile)) return
        ApplicationManager.getApplication().invokeLater {
            if (project.isDisposed) return@invokeLater
            val reason = StringUtil.escapeXmlEntities(params.reason)
            val configFile = StringUtil.escapeXmlEntities(params.configFile)
            NotificationGroupManager
                .getInstance()
                .getNotificationGroup("LitLupe")
                .createNotification(
                    "LitLupe is using the TypeScript 6 backend",
                    "$reason<br>Project config file: $configFile",
                    NotificationType.WARNING,
                ).addAction(
                    NotificationAction.createSimpleExpiring("Open LitLupe Settings") {
                        ShowSettingsUtil.getInstance().showSettingsDialog(project, LitLupeConfigurable::class.java)
                    },
                ).notify(project)
        }
    }

    fun updateStatus(params: ProjectStatus) = statusStore.update(params)

    fun addStatusListener(listener: () -> Unit): () -> Unit = statusStore.addListener(listener)

    fun clients(): Map<Installation, LitLspClientDescriptor> = clients.toMap()

    override fun dispose() {
        generation.incrementAndGet()
        statusStore.dispose()
    }
}

internal class ProjectStatusStore {
    private val map = ConcurrentHashMap<String, ProjectStatus>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    val statuses: Map<String, ProjectStatus> get() = map

    fun update(params: ProjectStatus) {
        map[params.project] = params
        notifyListeners()
    }

    fun clear() {
        map.clear()
        notifyListeners()
    }

    fun addListener(listener: () -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    fun dispose() {
        listeners.clear()
    }

    private fun notifyListeners() {
        for (listener in listeners) listener()
    }
}
