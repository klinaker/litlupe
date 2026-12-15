package io.github.litlupe

import com.google.gson.Gson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Path

class SettingsTest {
    @Test fun explicitOverridesOnly() {
        val state = LitLupeSettings.State()
        assertTrue(state.toLspConfig().isEmpty())
        state.overrides.putAll(
            mapOf(
                "strict" to "false",
                "globalTags" to "",
                "htmlTemplateTags" to "html,view",
                "no-unknown-tag-name" to "off",
                "maxProjectImportDepth" to "-1",
                "maxNodeModuleImportDepth" to "invalid",
            ),
        )
        assertEquals(
            mapOf(
                "strict" to false,
                "globalTags" to emptyList<String>(),
                "htmlTemplateTags" to listOf("html", "view"),
                "rules" to mapOf("no-unknown-tag-name" to "off"),
                "maxProjectImportDepth" to -1,
            ),
            state.toLspConfig(),
        )
        state.overrides.clear()
        assertTrue(state.toLspConfig().isEmpty())
    }

    @Test fun formatEffectiveSettingNumbersAndCollections() {
        assertEquals("-1", formatEffectiveSettingValue(-1.0))
        assertEquals("1", formatEffectiveSettingValue(1.0))
        assertEquals("0", formatEffectiveSettingValue(0.0))
        assertEquals("1.5", formatEffectiveSettingValue(1.5))
        assertEquals("html, raw", formatEffectiveSettingValue(listOf("html", "raw")))
        assertEquals("true", formatEffectiveSettingValue(true))
    }

    @Test fun formatEffectiveSettingMaps() {
        assertEquals("disable: false", formatEffectiveSettingValue(mapOf("disable" to false)))
        assertEquals(
            "disable: false, tags: [html, raw], depth: 2",
            formatEffectiveSettingValue(
                linkedMapOf("disable" to false, "tags" to listOf("html", "raw"), "depth" to 2.0),
            ),
        )
        assertEquals("outer: {inner: 1}", formatEffectiveSettingValue(mapOf("outer" to mapOf("inner" to 1.0))))
        assertEquals("", formatEffectiveSettingValue(emptyMap<String, Any>()))
    }

    @Test fun statusesAreGroupedUnderTheInstallationThatReportedThem() {
        val root = installation("/repo")
        val legacy = installation("/repo/packages/legacy")

        fun status(
            path: String,
            owner: Installation? = null,
        ) = ProjectStatus().apply {
            version = 1
            project = path
            this.owner = owner
        }
        // Sorting by path alone would put the legacy project before the root project.
        val rootProject = status("/repo/tsconfig.json", root)
        val rootOther = status("/repo/apps/tsconfig.json", root)
        val legacyProject = status("/repo/packages/legacy/tsconfig.json", legacy)
        val orphan = status("/elsewhere/tsconfig.json")
        val staleProject = status("/gone/tsconfig.json", installation("/gone"))
        val statuses = listOf(legacyProject, staleProject, orphan, rootProject, rootOther)
        assertEquals(
            listOf(
                root to listOf(rootOther, rootProject),
                legacy to listOf(legacyProject),
                null to listOf(orphan, staleProject),
            ),
            groupStatusesByInstallation(listOf(legacy, root), statuses),
        )
        assertEquals(
            listOf(root to emptyList(), legacy to emptyList<ProjectStatus>()),
            groupStatusesByInstallation(listOf(legacy, root), emptyList()),
        )
    }

    @Test fun statusOwnerIsNotSerialized() {
        val status =
            ProjectStatus().apply {
                version = 1
                project = "/repo/tsconfig.json"
                owner = installation("/repo")
            }
        val json = Gson().toJson(status)
        assertFalse("owner leaked into JSON: $json", json.contains("owner"))
        assertNull(
            Gson().fromJson("""{"version":1,"project":"/p","owner":{"root":"/x"}}""", ProjectStatus::class.java).owner,
        )
    }

    @Test fun displayPathRelativizesAndShortensLongPaths() {
        assertEquals(
            "packages/legacy/tsconfig.json",
            displayPath("/workspace/repo/packages/legacy/tsconfig.json", "/workspace/repo"),
        )
        val longPath =
            "/private/tmp/very/deeply/nested/workspace/packages/sub-package/" +
                "node_modules/@litlupe/language-server/lib/cli.js"
        val shortened = displayPath(longPath, null, maxLength = 48)
        assertTrue("Expected shortened path <= 48 chars, got ${shortened.length}: $shortened", shortened.length <= 48)
        assertTrue(shortened.endsWith("cli.js"))
    }

    @Test fun litTemplateInjectorModules() {
        for (module in listOf(
            "lit",
            "lit-html",
            "lit-element",
            "lit/html.js",
            "lit/static-html.js",
            "lit-html/static.js",
        )) {
            assertTrue("Expected $module to be recognized", isLitImportModule(module))
        }
        for (other in listOf("./html", "./html.js", "custom-lit", "react", "")) {
            assertFalse("Expected $other not to be recognized", isLitImportModule(other))
        }
    }

    @Test fun statusStoreNotifiesListenersUntilUnsubscribed() {
        val store = ProjectStatusStore()
        var notifications = 0
        val unsubscribe = store.addListener { notifications++ }
        val status =
            ProjectStatus().apply {
                version = 1
                project = "/repo/tsconfig.json"
                backend = "typescript71"
                settings = mapOf("strict" to true, "maxProjectImportDepth" to -1.0)
            }
        store.update(status)
        assertEquals(1, notifications)
        assertEquals(status, store.statuses["/repo/tsconfig.json"])
        store.clear()
        assertEquals(2, notifications)
        assertTrue(store.statuses.isEmpty())
        unsubscribe()
        store.update(status)
        assertEquals(2, notifications)
    }

    private fun installation(root: String) =
        Installation(
            root = Path.of(root),
            script = Path.of("$root/node_modules/cli.js"),
            version = "1.0.0",
            engines = ">=22",
        )
}
