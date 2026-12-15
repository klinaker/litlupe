package io.github.litlupe

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.vdurmont.semver4j.Semver
import java.nio.file.Path
import kotlin.io.path.isRegularFile
import kotlin.io.path.readText

internal const val PACKAGE = "@litlupe/language-server"
private val sections = listOf("dependencies", "devDependencies", "optionalDependencies")
private val localPrefixes = listOf("file:", "link:", "workspace:", "catalog:", "portal:")

internal data class Installation(
    val root: Path,
    val script: Path,
    val version: String,
    val engines: String,
) {
    fun supports(node: String) = Semver(node, Semver.SemverType.NPM).satisfies(engines)
}

private fun Path.manifest(): JsonObject? {
    val file = resolve("package.json")
    return if (file.isRegularFile()) JsonParser.parseString(file.readText()).asJsonObject else null
}

private fun Path.ancestorsWithin(boundary: Path) =
    generateSequence(this) { it.parent }
        .takeWhile { it.startsWith(boundary) }

private fun Path.declaredVersion(): String? {
    val manifest = manifest() ?: return null
    return sections.firstNotNullOfOrNull { manifest.getAsJsonObject(it)?.get(PACKAGE)?.asString }
}

// Resolve the bin directly. A package with no public exports cannot be resolved by its entry point.
internal fun discover(
    directory: Path,
    boundary: Path,
): Installation? {
    for (root in directory.ancestorsWithin(boundary)) {
        val spec = root.declaredVersion() ?: continue
        for (dir in root.ancestorsWithin(boundary)) {
            val pkg = dir.resolve("node_modules/$PACKAGE")
            val installed = pkg.manifest() ?: continue
            val version = installed.get("version").asString
            check(installed.get("name").asString == PACKAGE)
            // For local tarballs and workspace links only a direct install establishes ownership.
            val localSpec = localPrefixes.any(spec::startsWith)
            val matches =
                if (localSpec || spec == "latest") {
                    dir == root
                } else {
                    Semver(version, Semver.SemverType.NPM).satisfies(spec)
                }
            check(matches) { "$root declares $PACKAGE@$spec but found $version at $pkg. Run the project install." }
            val bin = installed.getAsJsonObject("bin").get("litlupe-lsp").asString
            val script = pkg.resolve(bin).normalize()
            check(script.startsWith(pkg) && script.isRegularFile()) { "Missing litlupe-lsp binary at $script" }
            return Installation(
                root,
                script.toRealPath(),
                version,
                installed.getAsJsonObject("engines").get("node").asString,
            )
        }
        error("Install $PACKAGE in $root")
    }
    return null
}
