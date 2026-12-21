package io.github.litlupe

import io.github.litlupe.Fixture.BROKEN_PIN
import io.github.litlupe.Fixture.COMPLETION
import io.github.litlupe.Fixture.CSS
import io.github.litlupe.Fixture.DECLARATION
import io.github.litlupe.Fixture.EVENTS
import io.github.litlupe.Fixture.FALLBACK
import io.github.litlupe.Fixture.NAVIGATION
import io.github.litlupe.Fixture.QUICK_FIX
import io.github.litlupe.Fixture.RENAME
import io.github.litlupe.Fixture.SETTINGS
import io.github.litlupe.Fixture.STARTUP
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.FileSystems
import java.nio.file.Path
import kotlin.io.path.appendText
import kotlin.io.path.createDirectories
import kotlin.io.path.deleteExisting
import kotlin.io.path.div
import kotlin.io.path.exists
import kotlin.io.path.name
import kotlin.io.path.readText
import kotlin.io.path.writeText

class FixtureSourcesTest {
    @get:Rule val folder = TemporaryFolder()
    private val root get() = folder.root.toPath() / "project"
    private val report get() = folder.root.toPath() / "report"
    private lateinit var fixtures: FixtureSources

    private fun src(input: Fixture) = root / input.path / "src"

    @Before fun prepare() {
        check(Path.of("src/testLitLupeUi/fixture").toFile().copyRecursively(root.toFile()))
        (root / "node_modules/@litlupe/language-server/lib").createDirectories().resolve("cli.js").writeText("server")
        (root / "package.json").writeText("""{"devDependencies":{"@litlupe/language-server":"1.0.3"}}""")
        fixtures = FixtureSources(root / ".")
    }

    @Test fun releaseMustMatchBuildFilesAndContents() {
        val build = root / "build.zip"
        FileSystems.newFileSystem(build, mapOf("create" to "true")).use { zip ->
            (zip.getPath("/litlupe/server").createDirectories() / "tsc").writeText("compiler")
        }
        val compiler = (root / "litlupe/server").createDirectories() / "tsc"
        compiler.writeText("compiler")
        verifyRelease(build, root)
        compiler.writeText("compileX")
        assertThrows(IllegalStateException::class.java) { verifyRelease(build, root) }
        compiler.writeText("compiler")
        (compiler.parent / "extra").writeText("")
        assertThrows(IllegalStateException::class.java) { verifyRelease(build, root) }
    }

    @Test fun pristineCopiesIncludeIndependentServerPackages() {
        assertTrue(".busi=" in (src(STARTUP) / "app.ts").readText())
        assertTrue("@inpt=" in (src(STARTUP) / "app.ts").readText())
        val base = sources(Path.of("src/testLitLupeUi/fixture/src"))
        assertEquals(base - "app.ts", sources(src(RENAME)) - "app.ts")
        assertTrue("afterInterpolation" in (src(RENAME) / "app.ts").readText())
        assertTrue("afterInterpolation" in (src(NAVIGATION) / "app.ts").readText())
        val css = (src(CSS) / "app.ts").readText()
        assertTrue("import { css, html } from 'lit';" in css && "colour: red;" in css)
        assertTrue(""""target": "es5"""" in (root / FALLBACK.path / "tsconfig.json").readText())
        assertTrue("typescript6" in (root / FALLBACK.path / "explicit/.litluperc.json").readText())
        assertFalse((root / FALLBACK.path / "explicit/package.json").exists())
        assertTrue("explicit/src/app.ts" in fixtures.original.getValue(FALLBACK))
        assertTrue("\"^99.0.0\"" in (root / BROKEN_PIN.path / "package.json").readText())
        assertTrue(".busi=" in (src(BROKEN_PIN) / "app.ts").readText())
        assertTrue(PACKAGE !in (root / "package.json").readText())
        assertTrue(PACKAGE in (root / RENAME.path / "package.json").readText())
        assertTrue("badattr" in (src(QUICK_FIX) / "app.ts").readText())
        assertTrue("const button = html`<button =" in (src(COMPLETION) / "app.ts").readText())
        assertTrue("</sa>" in (src(COMPLETION) / "app.ts").readText())
        assertTrue(PACKAGE in (root / DECLARATION.nested!! / "package.json").readText())
        assertTrue("nested/src/widget.ts" in fixtures.original.getValue(DECLARATION))
        val server = "node_modules/@litlupe/language-server/lib/cli.js"
        (root / server).writeText("changed")
        for (input in Fixture.entries - STARTUP) assertEquals("server", (root / input.path / server).readText())
        assertEquals("server", (root / DECLARATION.nested!! / server).readText())
    }

    @Test fun cssRequiresTheBaseLitImport() {
        val file = src(CSS) / "app.ts"
        val missingImport = file.readText().substringAfter('\n')
        file.writeText(missingImport)
        assertThrows(IllegalStateException::class.java) { CSS.prepare(file) }
        assertEquals(missingImport, file.readText())
    }

    @Test fun mutableConfigRejectsUnauthorizedAndSiblingEdits() {
        for (immutable in listOf(SETTINGS, STARTUP, FALLBACK)) {
            assertThrows(IllegalArgumentException::class.java) {
                fixtures.expectConfig(immutable, "package.json", "{}".toByteArray())
            }
        }
        assertThrows(IllegalStateException::class.java) {
            fixtures.expectConfig(BROKEN_PIN, "unknown.json", "{}".toByteArray())
        }
        assertThrows(IllegalStateException::class.java) {
            fixtures.expectConfig(BROKEN_PIN, "../../package.json", "{}".toByteArray())
        }

        val manifest = root / BROKEN_PIN.path / "package.json"
        val broken = manifest.readText()
        manifest.writeText(broken.replace("^99.0.0", "^1.0.3"))
        val unauthorized = assertThrows(IllegalStateException::class.java) { fixtures.verify(report / "unauth") }
        assertTrue(manifest.toString() in unauthorized.message!!)
        assertEquals(broken, manifest.readText())

        val repaired = broken.replace("^99.0.0", "^1.0.3")
        manifest.writeText(repaired)
        fixtures.expectConfig(BROKEN_PIN, "package.json", repaired.toByteArray())
        fixtures.verify(report / "repaired")

        manifest.writeText("$repaired ")
        val afterRepair = assertThrows(IllegalStateException::class.java) { fixtures.verify(report / "after") }
        assertTrue(manifest.toString() in afterRepair.message!!)
        assertEquals(repaired, manifest.readText())

        val explicitRc = root / FALLBACK.path / "explicit/.litluperc.json"
        val explicitText = explicitRc.readText()
        val siblingFailure =
            assertThrows(IllegalStateException::class.java) {
                fixtures.scenario(BROKEN_PIN, report / "sibling") {
                    explicitRc.appendText(" ")
                }
            }
        assertTrue(explicitRc.toString() in siblingFailure.message!!)
        assertEquals(explicitText, explicitRc.readText())
    }

    @Test fun failedEditIsReportedOnceAndLaterChangesStillFail() {
        val button = src(DECLARATION) / "button.ts"
        val failure =
            assertThrows(AssertionError::class.java) {
                fixtures.scenario(DECLARATION, report, saveOnFailure = { button.writeText("incorrect") }) {
                    val attempted = fixtures[DECLARATION] + ("button.ts" to "intended")
                    fixtures.expect(DECLARATION, attempted)
                    fail("save timed out")
                }
            }
        assertEquals("save timed out", failure.message)
        assertTrue("DECLARATION: [button.ts]" in failure.suppressed.single().message!!)
        val diff = (report / "DECLARATION/sources.diff").readText()
        assertTrue("-intended" in diff && "+incorrect" in diff)
        for (other in listOf(COMPLETION, EVENTS, NAVIGATION, QUICK_FIX, RENAME)) {
            fixtures.scenario(other, report / other.name) {}
        }
        button.writeText("late write")
        val late = assertThrows(IllegalStateException::class.java) { fixtures.verify(report / "late") }
        assertTrue("DECLARATION: [button.ts]" in late.message!!)
    }

    @Test fun saveChecksPeersAndCorruptedFutureCaseStillFailsOnEntry() {
        val failure =
            assertThrows(IllegalStateException::class.java) {
                fixtures.scenario(STARTUP, report) {
                    (src(RENAME) / "app.ts").appendText("unexpected change")
                    fixtures.verify(report, justSaved = STARTUP)
                    fail("Missed peer edit at save")
                }
            }
        assertTrue("RENAME: [app.ts]" in failure.message!!)
        assertTrue("unexpected change" in (report / "RENAME/sources.diff").readText())
        fixtures.scenario(EVENTS, report / "events") {}
        assertThrows(IllegalStateException::class.java) {
            fixtures.scenario(RENAME, report / "rename") { fail("Ran on a corrupt fixture") }
        }
    }

    @Test fun saveUsesMatchingSnapshotButExitStillChecksTheWholeTree() {
        val dir = src(QUICK_FIX)
        val backup = dir / "app.ts___jb_tmp___"
        val failure =
            assertThrows(IllegalStateException::class.java) {
                fixtures.scenario(QUICK_FIX, report) {
                    assertEquals(fixtures[QUICK_FIX], savedSources(dir))
                    backup.writeText("temporary")
                    fixtures.verify(report, justSaved = QUICK_FIX)
                    backup.deleteExisting()
                    fixtures.verify(report)
                    backup.writeText("persistent")
                    assertNotEquals(fixtures[QUICK_FIX], savedSources(dir))
                }
            }
        assertTrue(backup.name in failure.message!!)
        assertEquals("persistent", (report / "QUICK_FIX/actual" / backup.name).readText())
    }

    @Test fun crossFileEditsAndHistoryIdentifyTheChangedDocument() {
        val before = fixtures[DECLARATION]
        val first = before + ("button.ts" to "first")
        val second = first + ("panel.ts" to "second")
        assertEquals(setOf("button.ts"), fixtures.expect(DECLARATION, first))
        assertEquals(setOf("panel.ts"), fixtures.expect(DECLARATION, second))
        assertEquals(setOf("panel.ts"), fixtures.expect(DECLARATION, first))
        assertEquals(setOf("button.ts"), fixtures.expect(DECLARATION, before))
    }

    @Test fun localSettingsMustPreserveSharedFilesEvenWhenSavingSources() {
        for (input in listOf(STARTUP, SETTINGS)) {
            for (name in listOf(".litluperc.json", "tsconfig.json", "package.json")) {
                val file = root / input.path / name
                val text = file.readText()
                file.appendText(" ")
                val error = assertThrows(IllegalStateException::class.java) { fixtures.verify(report, SETTINGS) }
                assertTrue(file.toString() in error.message!!)
                assertEquals(text, file.readText())
                assertEquals("$text ", (report / "config/actual" / input.path / name).readText())
            }
        }
    }

    @Test fun deletedConfigAndSourceEditsAreReportedTogetherWithoutBreakingTheNextScenario() {
        val config = root / SETTINGS.path / ".litluperc.json"
        val original = config.readText()
        val failure =
            assertThrows(IllegalStateException::class.java) {
                fixtures.scenario(SETTINGS, report) {
                    config.deleteExisting()
                    (src(SETTINGS) / "app.ts").appendText("unexpected change")
                }
            }
        assertTrue(config.toString() in failure.message!!)
        assertTrue("SETTINGS: [app.ts]" in failure.message!!)
        assertTrue(".litluperc.json" in (report / "config/sources.diff").readText())
        assertTrue("unexpected change" in (report / "SETTINGS/sources.diff").readText())
        assertEquals(original, config.readText())
        fixtures.scenario(EVENTS, report / "events") {}
    }

    @Test fun highlightsRequireExactRangesSeverityAndProvider() {
        val tags = "<x-a></x-a><x-a></x-a>".ranges("x-a", "<")
        val warning = "Unknown tag <x-a>"
        val first = "1..4 $warning.\tWARNING\tLSP"
        val second = "12..15 $warning.\tWARNING\tLSP"
        assertTrue("$second\n$first".hasHighlights(tags, warning))
        assertFalse("$first\n$first".hasHighlights(tags, warning))
        assertFalse("$first\n$first\n$second".hasHighlights(tags, warning))
        assertFalse(first.hasHighlights(emptyList(), warning))
        val stale = "20..23 Unknown tag <x-b>.\tWARNING\tLSP"
        assertFalse("$first\n$second\n$stale".hasHighlights(tags, "Unknown tag <"))
        assertFalse("1..6 Unknown event 'click'.\tWARNING\tLSP".hasHighlights(emptyList(), "Unknown event '"))
        val native = "1..7 Attribute @input is not allowed here\tWARNING\tHtmlUnknownAttribute"
        val text = " @input"
        assertTrue(native.nativeWarning(text, "@input"))
        assertFalse(native.replace("WARNING", "ERROR").nativeWarning(text, "@input"))
        assertFalse(native.replace("HtmlUnknownAttribute", "LSP").nativeWarning(text, "@input"))
        assertFalse(native.nativeWarning(" $text", "@input"))

        // noNativeWarning rejects both live range warnings and stale message warnings.
        val fixedField = "<input ?disabled=\${false} badattr>"
        val badattrRange = fixedField.ranges("badattr").single()
        val disabledRange = fixedField.ranges("?disabled").single()
        val cleanSnapshot = "$badattrRange Attribute badattr is not allowed here\tWARNING\tHtmlUnknownAttribute"
        assertTrue(cleanSnapshot.nativeWarning(fixedField, "badattr"))
        assertTrue(cleanSnapshot.noNativeWarning(fixedField, "?disabled"))
        assertTrue(cleanSnapshot.noNativeWarning(fixedField, "disabld"))

        val spuriousDisabled =
            listOf(
                cleanSnapshot,
                "$disabledRange Attribute ?disabled is not allowed here\tWARNING\tHtmlUnknownAttribute",
            ).joinToString("\n")
        assertFalse(spuriousDisabled.noNativeWarning(fixedField, "?disabled"))

        val staleDisabld =
            listOf(
                cleanSnapshot,
                "7..14 Attribute disabld is not allowed here\tWARNING\tHtmlUnknownAttribute",
            ).joinToString("\n")
        assertFalse(staleDisabld.noNativeWarning(fixedField, "disabld"))

        val eventText = "<button @clik=\${() => {}} badattr></button>"
        val clikRange = eventText.ranges("@clik").single()
        val spuriousClik = "$clikRange Attribute @clik is not allowed here\tWARNING\tHtmlUnknownAttribute"
        assertFalse(spuriousClik.noNativeWarning(eventText, "@clik"))
        assertTrue(
            "$clikRange Unknown event 'clik'.\tWARNING\tLSP".noNativeWarning(eventText, "@clik"),
        )
    }
}
