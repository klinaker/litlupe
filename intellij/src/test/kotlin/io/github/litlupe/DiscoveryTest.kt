package io.github.litlupe

import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent
import com.intellij.openapi.vfs.newvfs.events.VFileCreateEvent
import com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.createDirectories
import kotlin.io.path.createFile
import kotlin.io.path.deleteExisting
import kotlin.io.path.writeText

class DiscoveryTest {
    @get:Rule val folder = TemporaryFolder()
    private val root get() = folder.root.toPath()

    private fun declare(
        dir: Path,
        version: String,
        section: String = "devDependencies",
    ) {
        dir.createDirectories().resolve("package.json").writeText("""{"$section":{"$PACKAGE":"$version"}}""")
    }

    private fun install(
        dir: Path,
        version: String,
    ): Path {
        val pkg = dir.resolve("node_modules/$PACKAGE").createDirectories()
        pkg.resolve("package.json").writeText(
            """
            {
                "name": "$PACKAGE",
                "version": "$version",
                "engines": {"node": "^24 || ^26"},
                "bin": {"litlupe-lsp": "lib/cli.js"}
            }
            """.trimIndent(),
        )
        return pkg
            .resolve("lib")
            .createDirectories()
            .resolve("cli.js")
            .createFile()
    }

    @Test fun nestedDeclarationsAndHoisting() {
        val pkg = root.resolve("packages/app")
        val src = pkg.resolve("src").createDirectories()
        val outer = install(root, "1.0.0")
        assertNull(discover(src, root))
        declare(root, "^1", "dependencies")
        declare(pkg, "^2", "peerDependencies")
        assertEquals(root, discover(src, root)?.root)
        declare(pkg, "^1", "optionalDependencies")
        assertEquals(pkg, discover(src, root)?.root)
        assertEquals(outer.toRealPath(), discover(src, root)?.script)
        declare(pkg, "^2")
        assertThrows(IllegalStateException::class.java) { discover(src, root) }
        val nested = install(pkg, "2.1.0")
        assertEquals(nested.toRealPath(), discover(src, root)?.script)
        nested.deleteExisting()
        assertThrows(IllegalStateException::class.java) { discover(src, root) }
        assertNull(discover(src, src))
    }

    @Test fun bundleForConfiguredProjectsUnlessAnInstallationIsDeclared() {
        val bundle = root.resolve("plugin/server")
        val script = install(bundle, "1.0.3")
        val project = root.resolve("project")
        val src = project.resolve("nested/src").createDirectories()
        root.resolve("tsconfig.json").createFile()
        assertNull(discover(src, project, bundle))
        for (config in listOf("tsconfig.json", "jsconfig.json")) {
            val file = src.parent.resolve(config).createFile()
            val found = discover(src, project, bundle)!!
            assertEquals(project, found.root)
            assertEquals(script.toRealPath(), found.script)
            assertEquals("1.0.3", found.version)
            assertTrue(found.supports("24.0.0"))
            file.deleteExisting()
        }
        project.resolve("tsconfig.json").createFile()
        declare(src.parent, "^2")
        assertThrows(IllegalStateException::class.java) { discover(src, project, bundle) }
        val local = install(project, "2.0.0")
        assertEquals(local.toRealPath(), discover(src, project, bundle)?.script)
        declare(src.parent, "^3")
        assertThrows(IllegalStateException::class.java) { discover(src, project, bundle) }
    }

    @Test fun symlinkAndEngines() {
        declare(root, "1.0.0")
        assertThrows(IllegalStateException::class.java) { discover(root, root) }
        val script = install(root.resolve("store with spaces"), "1.0.0")
        val link = root.resolve("node_modules/$PACKAGE")
        link.parent.createDirectories()
        Files.createSymbolicLink(link, script.parent.parent)
        val server = discover(root, root)!!
        assertEquals(script.toRealPath(), server.script)
        assertFalse(server.supports("22.13.0"))
        assertTrue(server.supports("24.0.0"))
        assertTrue(server.supports("26.0.0"))
        assertFalse(server.supports("25.0.0"))
    }
}

class DiscoveryEventsTest : BasePlatformTestCase() {
    fun testConfigPresenceAndPackageContentsAffectDiscovery() {
        val pkg = myFixture.addFileToProject("app/package.json", "{}").virtualFile
        val config = myFixture.addFileToProject("app/tsconfig.json", "{}").virtualFile
        val other = myFixture.addFileToProject("other/file.json", "{}").virtualFile

        fun inApp(path: String) = path.startsWith(pkg.parent.path + "/")

        assertTrue(VFileContentChangeEvent(null, pkg, 1, 2).affectsDiscovery(::inApp))
        assertFalse(VFileContentChangeEvent(null, config, 1, 2).affectsDiscovery(::inApp))
        val create = VFileCreateEvent(null, pkg.parent, "jsconfig.json", false, null, null, null)
        assertTrue(create.affectsDiscovery(::inApp))
        assertTrue(VFileDeleteEvent(null, config).affectsDiscovery(::inApp))
        assertTrue(VFileMoveEvent(null, config, other.parent).affectsDiscovery(::inApp))
        val rename = VFilePropertyChangeEvent(null, config, VirtualFile.PROP_NAME, config.name, "old.json")
        assertTrue(rename.affectsDiscovery(::inApp))
    }
}
