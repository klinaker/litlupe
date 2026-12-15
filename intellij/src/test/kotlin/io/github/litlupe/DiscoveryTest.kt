package io.github.litlupe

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
