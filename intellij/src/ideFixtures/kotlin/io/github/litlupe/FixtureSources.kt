package io.github.litlupe

import java.io.UncheckedIOException
import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import kotlin.io.path.appendText
import kotlin.io.path.copyTo
import kotlin.io.path.createDirectories
import kotlin.io.path.deleteIfExists
import kotlin.io.path.div
import kotlin.io.path.isDirectory
import kotlin.io.path.pathString
import kotlin.io.path.readBytes
import kotlin.io.path.readText
import kotlin.io.path.relativeTo
import kotlin.io.path.writeBytes
import kotlin.io.path.writeText

private fun files(
    dir: Path,
    base: Path = dir,
) = Files.walk(dir).use { paths ->
    paths.filter { !it.isDirectory() }.toList().associateBy { it.relativeTo(base).pathString }
}

fun sources(dir: Path) = files(dir).mapValues { it.value.readText() }

// Bind the installed release to this checkout's unsigned build, including searchable options.
internal fun verifyRelease(
    build: Path,
    plugins: Path,
) {
    FileSystems.newFileSystem(build).use { zip ->
        val expected = files(zip.getPath("/"))
        val installed = files(plugins / "litlupe", plugins)
        check(expected.isNotEmpty() && installed.keys == expected.keys) { "Unexpected release files" }
        for ((name, file) in expected) {
            check(Files.mismatch(file, installed.getValue(name)) == -1L) {
                "Installed $name differs from the current build"
            }
        }
        println("Confirmed ${expected.size} installed release files")
    }
}

// IDEA can remove a safe-write backup during either Files.walk or readString.
// Retry the whole snapshot. A backup that stays on disk must still fail equality.
internal fun savedSources(dir: Path) =
    try {
        sources(dir)
    } catch (_: NoSuchFileException) {
        null
    } catch (e: UncheckedIOException) {
        if (e.cause is NoSuchFileException) null else throw e
    }

internal fun savedSources(
    project: Path,
    subproject: String? = null,
): Map<String, String>? {
    val main = savedSources(project / "src") ?: return null
    if (subproject == null) return main
    val extra = savedSources(project / subproject / "src") ?: return null
    return main + extra.mapKeys { (name, _) -> "$subproject/src/$name" }
}

private val eventTemplates =
    $$"""
    import { html as view, svg } from 'lit';
    const handler = () => {};
    const events = html`
        <section ?data-expanded=${true}>
            <input @change=${(e: Event) => {}} ?disabled="${false}" .value=${'query'} badattr />
            <input ?disabled=${'wrong'} .valeu="${'typo'}" />
        </section>
        <button @clik=${handler}></button>`;
    const alias = view`<input @input=${handler} badalias ?disabled=${false} .value=${'ok'} @blur=${42} />`;
    const icon = svg`<circle @click=${handler} badsvg @focus=${handler}${handler} />`;
    """.trimIndent() + "\n"

private val completionTemplates =
    $$"""
    const handler = () => {};
    const button = html`<button =${handler}></button>`;
    const closing = html`<save-button .busy=${true}></sa>`;
    """.trimIndent() + "\n"

private val quickFixTemplates =
    $$"""
    const field = html`<input disabld=${false} badattr>`;
    const typo = html`<save-buton .busy=${true}></save-buton>`;
    const other = html`<save-buton></save-buton>`;
    """.trimIndent() + "\n"

private val nestedWidgetSource =
    """
    export class NestedWidget extends HTMLElement {
    	nestedCounts = 0;
    	nestedOld = false;
    }

    customElements.define('nested-widget', NestedWidget);
    """.trimIndent() + "\n"

private val panelSource =
    """
    import { LitElement } from 'lit';
    import { customElement } from 'lit/decorators.js';

    @customElement('info-panel')
    export class InfoPanel extends LitElement {}
    """.trimIndent() + "\n"

private fun prepareDeclaration(
    file: Path,
    text: String,
    binding: String,
) {
    file.resolveSibling("panel.ts").writeText(panelSource)
    file.parent.parent
        .resolve("nested/src")
        .createDirectories()
        .resolve("widget.ts")
        .writeText(nestedWidgetSource)
    val templates =
        $$"""
        const panel = html`<info-panel ?is-ready=${true}></info-panel>`;
        const nested = html`<nested-widget .nestedCount=${42} .nestedReady=${true}></nested-widget>`;
        """.trimIndent() + "\n"
    file.writeText(
        "import './panel.js';\nimport '../nested/src/widget.js';\n" +
            text.replaceFirst(binding, "$binding .numItems=\${42}") +
            templates,
    )
}

private val interpolationTemplate =
    $$"""
    const before = 'prefix';

    export const afterInterpolation = html`${before}<save-button .busy=${true}></save-button>`;
    """.trimIndent() + "\n"

private val cssTemplate =
    $$"""
    const gap = css`8px`;
    const styles = css`
        :host {
            padding: ${gap};
            colour: red;
        }
    `;
    """.trimIndent() + "\n"

private val fallbackTsConfig =
    """
    {
        "compilerOptions": {
            "target": "es5",
            "module": "ESNext",
            "moduleResolution": "Bundler",
            "strict": true,
            "noEmit": true
        },
        "include": ["src"]
    }
    """.trimIndent() + "\n"

private val explicitTsConfig =
    """
    {
        "compilerOptions": {
            "target": "ES2022",
            "module": "NodeNext",
            "strict": true,
            "noEmit": true
        },
        "include": ["src"]
    }
    """.trimIndent() + "\n"

private fun prepareFallback(
    file: Path,
    text: String,
) {
    file.writeText(text.replaceFirst(".busy=", ".busi="))
    val caseDir = file.parent.parent
    (caseDir / "tsconfig.json").writeText(fallbackTsConfig)
    val explicit = caseDir / "explicit"
    check((caseDir / "src").toFile().copyRecursively((explicit / "src").toFile()))
    (explicit / "tsconfig.json").writeText(explicitTsConfig)
    (explicit / ".litluperc.json").writeText(
        """{ "compilerBackend": "typescript6", "strict": true }""" + "\n",
    )
}

private fun prepareBrokenPin(
    file: Path,
    text: String,
) {
    file.writeText(text.replaceFirst(".busy=", ".busi="))
    val manifest = file.parent.parent / "package.json"
    val valid = manifest.readText()
    val pin = Regex("""("@litlupe/language-server"\s*:\s*)"[^"]+"""")
    val broken = valid.replace(pin, """$1"^99.0.0"""")
    check(broken != valid) { "Missing @litlupe/language-server dependency in $manifest" }
    manifest.writeText(broken)
}

enum class Fixture {
    STARTUP,
    RENAME,
    NAVIGATION,
    QUICK_FIX,
    MISSING_IMPORT,
    COMPLETION,
    EVENTS,
    DECLARATION,
    SETTINGS,
    CSS,
    FALLBACK,
    BROKEN_PIN,
    ;

    // Keep automatic startup at the project root. Other cases get independent server
    // installations, tsconfigs and documents.
    val path get() = if (this == STARTUP) "" else "cases/$name/"
    val nested get() = if (this == DECLARATION) "${path}nested/" else null
    val subproject
        get() =
            when (this) {
                DECLARATION -> "nested"
                FALLBACK -> "explicit"
                else -> null
            }
    val mutableConfig get() = this == BROKEN_PIN

    fun prepare(file: Path) {
        val text = file.readText()
        val binding = ".busy=\${true} unknown-attr"
        check(binding in text) { "Missing $binding in $file" }
        when (this) {
            RENAME, NAVIGATION -> {
                file.appendText(interpolationTemplate)
            }

            STARTUP, QUICK_FIX -> {
                file.writeText(text.replaceFirst(".busy=", ".busi=") + "const typeError: string = 42;\n")
                if (this == STARTUP) {
                    file.appendText(
                        $$"""
                        const list = html`<p>Items<ul></ul></p>`;
                        const rootListener = html`<button @inpt=${() => {}} badroot></button>`;
                        """.trimIndent() + "\n",
                    )
                } else {
                    file.appendText(quickFixTemplates)
                }
            }

            MISSING_IMPORT -> {
                file.writeText(text.replace("import './button.js';\n\n", ""))
            }

            // Start with .bu present so auto-popup cannot race the deterministic resolved-row test.
            COMPLETION -> {
                file.writeText(text.replaceFirst(binding, ".bu") + "\n" + completionTemplates)
            }

            EVENTS -> {
                file.appendText(eventTemplates)
            }

            SETTINGS -> {
                file.appendText(
                    $$"""
                    const listener = html`<button @clik=${() => {}} badattr></button>`;
                    const typeError: string = 42;
                    """.trimIndent() + "\n",
                )
            }

            DECLARATION -> {
                prepareDeclaration(file, text, binding)
            }

            CSS -> {
                val htmlImport = "import { html } from 'lit';"
                check(htmlImport in text) { "Missing $htmlImport in $file" }
                file.writeText(text.replace(htmlImport, "import { css, html } from 'lit';") + cssTemplate)
            }

            FALLBACK -> {
                prepareFallback(file, text)
            }

            BROKEN_PIN -> {
                prepareBrokenPin(file, text)
            }
        }
    }
}

internal class FixtureSources(
    directory: Path,
) {
    private val root = directory.normalize()
    private val configFiles = listOf("package.json", "tsconfig.json", ".litluperc.json")

    init {
        // Copy the pristine consumer before preparing any case, including STARTUP at the root.
        // Each local server resolves its dependencies from the verified root installation.
        val serverPaths = configFiles + listOf("node_modules/@litlupe/language-server")
        val paths = serverPaths + listOf("src")
        for (input in Fixture.entries) {
            if (input == Fixture.STARTUP) continue
            for (path in paths) {
                check((root / path).toFile().copyRecursively((root / input.path / path).toFile()))
            }
            input.nested?.let { nested ->
                for (path in serverPaths) {
                    check((root / path).toFile().copyRecursively((root / nested / path).toFile()))
                }
            }
        }
        // The root must use the bundle even with an undeclared server in node_modules.
        Path.of("src/testLitLupeUi/fixture/package.json").copyTo(root / "package.json", overwrite = true)
    }

    private fun src(input: Fixture) = root / input.path / "src"

    private fun currentSources(input: Fixture): Map<String, String> {
        val main = sources(src(input))
        val subproject = input.subproject ?: return main
        return main + sources(root / input.path / subproject / "src").mapKeys { (name, _) -> "$subproject/src/$name" }
    }

    val original =
        Fixture.entries.associateWith { input ->
            input.prepare(src(input) / "app.ts")
            currentSources(input)
        }
    private val expected = original.toMutableMap()
    private val shared =
        buildMap {
            for (input in Fixture.entries) {
                for (dir in listOfNotNull(input.path, input.nested)) {
                    for (name in configFiles) {
                        val file = root / dir / name
                        put(file, file.readBytes())
                    }
                }
                val subproject = input.subproject
                if (subproject != null && input.nested == null) {
                    for (name in listOf("tsconfig.json", ".litluperc.json")) {
                        val file = root / input.path / subproject / name
                        put(file, file.readBytes())
                    }
                }
            }
        }.toMutableMap()

    operator fun get(input: Fixture) = expected.getValue(input)

    fun expectConfig(
        input: Fixture,
        relativePath: String,
        bytes: ByteArray,
    ) {
        require(input.mutableConfig) { "Config for $input is immutable" }
        val caseDir = root / input.path
        val file = (caseDir / relativePath).normalize()
        check(file.startsWith(caseDir) && file in shared) { "Untracked config file $file for $input" }
        shared[file] = bytes.copyOf()
    }

    fun expect(
        input: Fixture,
        files: Map<String, String>,
    ): Set<String> {
        val before = get(input)
        expected[input] = files
        return files.filter { (name, text) -> before[name] != text }.keys
    }

    fun scenario(
        input: Fixture,
        report: Path,
        saveOnFailure: () -> Unit = {},
        test: () -> Unit,
    ) {
        // Even a previously reported write to a future case must fail its pristine entry check.
        expected[input] = original.getValue(input)
        verify(report)
        try {
            test()
        } catch (failure: Throwable) {
            // Capture a pending failed edit here, before the next scenario saves all documents.
            runCatching(saveOnFailure).onFailure(failure::addSuppressed)
            runCatching { verify(report) }.onFailure(failure::addSuppressed)
            throw failure
        }
        verify(report)
    }

    fun verify(
        report: Path,
        justSaved: Fixture? = null,
    ) {
        val changes = mutableListOf<String>()
        val config = report / "config"
        for ((file, bytes) in shared) {
            val actual =
                try {
                    file.readBytes()
                } catch (_: NoSuchFileException) {
                    null
                }
            if (bytes.contentEquals(actual)) continue
            changes.add("Shared configuration changed: $file")
            val path = file.relativeTo(root)
            val wanted = config / "expected" / path
            val found = config / "actual" / path
            wanted.parent.createDirectories()
            found.parent.createDirectories()
            wanted.writeBytes(bytes)
            if (actual != null) found.writeBytes(actual)
            // Restore the disposable fixture so one failed scenario cannot poison the rest.
            file.deleteIfExists()
            file.writeBytes(bytes)
        }
        if (changes.isNotEmpty()) compareTrees(config)
        // The save poll already compared this entire tree, including temporary files.
        for (input in Fixture.entries.filterNot { it == justSaved }) {
            val wanted = get(input)
            val actual = currentSources(input)
            if (actual == wanted) continue
            val names = (wanted.keys + actual.keys).filter { wanted[it] != actual[it] }
            changes.add("$input: $names")
            writeDiff(report / input.name, wanted, actual)
            // Track further edits to this tree without repeating the same failure in later cases.
            // Never refresh successful or untouched peers from disk.
            expected[input] = actual
        }
        check(changes.isEmpty()) { "Unexpected fixture changes in $changes (see $report)" }
    }

    private fun writeDiff(
        dir: Path,
        wanted: Map<String, String>,
        actual: Map<String, String>,
    ) {
        for ((side, files) in listOf("expected" to wanted, "actual" to actual)) {
            val tree = (dir / side).createDirectories()
            files.forEach { (name, text) ->
                val file = tree / name
                file.parent.createDirectories()
                file.writeText(text)
            }
        }
        compareTrees(dir)
    }

    private fun compareTrees(dir: Path) {
        val diff =
            ProcessBuilder("diff", "-ru", "expected", "actual")
                .directory(dir.toFile())
                .redirectErrorStream(true)
                .redirectOutput((dir / "sources.diff").toFile())
        check(diff.start().waitFor() == 1) { "Could not compare source trees in $dir" }
    }
}
