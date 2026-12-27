import org.gradle.process.JavaExecSpec
import org.jetbrains.intellij.platform.gradle.TestFrameworkType
import org.jetbrains.intellij.platform.gradle.tasks.BuildPluginTask
import org.jetbrains.intellij.platform.gradle.tasks.BuildPluginVariantsTask
import org.jetbrains.intellij.platform.gradle.tasks.PreparePluginVariantTask
import org.jetbrains.intellij.platform.gradle.tasks.PrepareSandboxTask
import org.jetbrains.intellij.platform.gradle.tasks.VerifyPluginTask
import java.util.UUID
import java.util.zip.ZipFile
import kotlin.time.TimeMark
import kotlin.time.TimeSource

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.5.0"
    id("org.jetbrains.intellij.platform") version "2.20.1"
    id("org.jlleitschuh.gradle.ktlint") version "15.0.1"
    id("dev.detekt") version "2.0.0-alpha.8"
}

group = "io.github.litlupe"
version = "1.2.0"

kotlin {
    jvmToolchain(21)
    compilerOptions.allWarningsAsErrors.set(true)
    sourceSets.configureEach {
        if (name == "test" || name == "testLitLupeUi") kotlin.srcDir("src/ideFixtures/kotlin")
    }
}

ktlint {
    version.set("1.8.0")
}

detekt {
    source.setFrom("build.gradle.kts", "settings.gradle.kts")
    buildUponDefaultConfig.set(true)
    config.setFrom("detekt.yml")
}

// Run type-aware rules such as UnusedPrivateFunction on each Kotlin compilation.
tasks.named("detekt") {
    dependsOn("detektMain", "detektTest", "detektTestLitLupeUi")
}

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    intellijPlatform {
        intellijIdea("2026.1.4")
        bundledPlugin("JavaScript")
        bundledPlugin("com.intellij.css")
        testFramework(TestFrameworkType.Platform)
    }
}

intellijPlatform {
    pluginConfiguration {
        ideaVersion {
            sinceBuild = "261.26222"
            untilBuild = providers.gradleProperty("maxIdeBranch").map { "$it.*" }
        }
        changeNotes =
            """
            <h3>1.2.0</h3>
            <ul>
                <li>Record slow operations from Tools &gt; LitLupe or save the last 60 seconds with the optional rolling buffer.</li>
                <li>Check quick fixes against unsaved changes before applying them, including edits in other projects.</li>
                <li>Complete closing tags without duplicating the closing bracket and accept suggestions while details are still loading.</li>
                <li>Bundle language server 1.1.0 with improved type checks for inherited properties and generic callbacks. Update a project-pinned server to 1.1.0 to use tracing.</li>
                <li>Supported platforms are macOS on Apple Silicon, Linux ARM64 and Linux x64.</li>
            </ul>

            <h3>1.1.0</h3>
            <ul>
                <li>Start the bundled LitLupe language server in trusted TypeScript and JavaScript projects. No project installation is required.</li>
                <li>Keep using the nearest declared <code>@litlupe/language-server</code> when a project specifies one.</li>
            </ul>
            <h3>1.0.1</h3>
            <ul>
                <li>Prevent false "Unknown HTML attribute" warnings for Lit event bindings such as <code>@click=${'$'}{handler}</code> in HTML and SVG templates.</li>
                <li>Clarify the template injection setting and how to set up the project-local language server.</li>
            </ul>
            <h3>1.0.0</h3>
            <ul>
                <li>First release of the LitLupe bridge. Starts the project-local <code>@litlupe/language-server</code> over LSP for Lit template diagnostics, completion, hover, definitions, rename and quick fixes.</li>
                <li>Discovers the server from the nearest package that declares it, including nested packages in monorepos. Supports npm, pnpm and Yarn with <code>node_modules</code>.</li>
                <li>Navigate to a custom element's declaration or rename its tag across the project from an opening or closing tag.</li>
                <li>Settings under <b>Languages &amp; Frameworks | LitLupe</b> for automatic startup, injection, restart and local overrides of the shared <code>.litluperc.json</code> configuration.</li>
                <li>Notifies when the server falls back from the TypeScript 7.1 backend to TypeScript 6.</li>
                <li>Replaces the <code>com.jackolope.lit</code> plugin. Disable it before enabling LitLupe.</li>
            </ul>
            """.trimIndent()
    }

    pluginVerification {
        ides {
            val target = providers.gradleProperty("verifyIde").orNull
            for (ide in target.orEmpty().split(",")) {
                when {
                    ide.isEmpty() || ide == "current" -> current()
                    ide.startsWith("/") -> local(ide)
                    else -> create(ide.substringBefore("-"), ide.substringAfter("-"))
                }
            }
        }
    }
}

// The platform plugin otherwise falls back to the unsigned ZIP when signing is skipped.
tasks.named("publishPlugin") {
    doFirst { error("Upload the independently verified signed ZIP manually. See intellij/README.md.") }
}

val buildServer =
    tasks.register<Exec>("buildServer") {
        workingDir = rootDir.parentFile
        commandLine("pnpm", "--filter", "@litlupe/language-server...", "run", "build")
    }

val serverStage = layout.buildDirectory.dir("server-stage")
val installServer =
    tasks.register<Exec>("installServer") {
        workingDir = rootDir.parentFile
        commandLine("bash", "scripts/bundle-server.sh", serverStage.get().asFile)
        inputs.files("../package.json", "../pnpm-lock.yaml", "../pnpm-workspace.yaml", "../scripts/bundle-server.sh")
        inputs.files(fileTree("../packages") { include("*/package.json") })
        outputs.dir(serverStage)
    }

tasks.withType<PrepareSandboxTask>().configureEach {
    if (name != "prepareSandbox" && name != "prepareSandbox_runIde") return@configureEach
    dependsOn(buildServer, installServer)
    into("litlupe/server") {
        from("../LICENSE.md")
        // The JavaScript dependencies are common to both installs.
        from(serverStage.map { it.dir("linux/node_modules") }) {
            into("node_modules")
            exclude("@litlupe/**", "@typescript/typescript-*/**", "**/.*", "**/*.map", "**/test/**", "**/tests/**")
            exclude("typescript/lib/_tsc.js", "typescript/lib/*/diagnosticMessages.generated.json")
        }
        for (pkg in listOf("language-server", "analyzer", "web-component-analyzer")) {
            from("../packages/$pkg") {
                into("node_modules/@litlupe/$pkg")
                include("package.json", "lib/**/*.js", "lib/**/*.json")
            }
        }
        includeEmptyDirs = false
    }
}

val platforms =
    mapOf(
        "mac_arm64" to "darwin-arm64",
        "linux_arm64" to "linux-arm64",
        "linux_x86_64" to "linux-x64",
    )

intellijPlatform.nativeVariants {
    enabled = true
    for ((target, platform) in platforms) {
        val pkg = "node_modules/@typescript/typescript-$platform"
        val compiler = serverStage.map { it.dir("${platform.substringBefore('-')}/$pkg") }
        val stage =
            tasks.register<Sync>("stageCompiler_$target") {
                dependsOn(installServer)
                into(layout.buildDirectory.dir("native/$target"))
                from(compiler) { into("server/$pkg") }
                from(compiler.map { it.file("package.json") }) {
                    into("server/node_modules/typescript-7.1")
                    rename { "litlupe-platform.json" }
                }
            }
        val os = if (target.startsWith("mac_")) mac else linux
        val files = if (target.endsWith("_arm64")) os.arm64 else os.x86_64
        files.from(stage)
    }
}

// The platform plugin registers tasks for every OS and CPU combination.
tasks.withType<PreparePluginVariantTask>().configureEach {
    enabled = name.removePrefix("preparePluginVariant_") in platforms
}

tasks.withType<BuildPluginTask>().configureEach {
    if (name == "buildPlugin") {
        destinationDirectory.set(layout.buildDirectory.dir("intermediates/unsupported"))
    } else {
        enabled = name.removePrefix("buildPluginVariants_") in platforms
    }
    filesMatching("**/@typescript/*/lib/tsc") {
        permissions { unix("755") }
    }
}

val archives =
    platforms.keys.associateWith { target ->
        tasks.named<Zip>("buildPluginVariants_$target").flatMap { it.archiveFile }
    }

tasks.named<BuildPluginVariantsTask>("buildPluginVariants") {
    setDependsOn(archives.values)
    archiveFiles.setFrom(archives.values)
}

val hostOs = if (System.getProperty("os.name").startsWith("Mac")) "mac" else "linux"
val hostArch = if (System.getProperty("os.arch") in listOf("arm64", "aarch64")) "arm64" else "x86_64"
val host = "${hostOs}_$hostArch"

// The platform plugin catches resolution failures and drops the underlying download error.
val verifierCli = configurations.named("intellijPluginVerifier").map { it.singleFile }

tasks.withType<VerifyPluginTask>().configureEach {
    pluginVerifierExecutable.set(intellijPlatform.pluginVerification.cliPath.orElse(layout.file(verifierCli)))
    // The verification SDK lacks Marketplace's OS and CPU modules. Check them in inspectZip.
    dependsOn("inspectZip")
    freeArgs.add("-ignore-os-arch")
    javaLauncher.set(javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(25)) })
}

// Plugin Verifier spends most of a run reading the IDE. The archives share the same classes,
// so check them all in one process. The upstream task accepts only a single archive.
abstract class VerifyArchivesTask : VerifyPluginTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NAME_ONLY)
    abstract val pluginArchives: ConfigurableFileCollection

    override fun args(args: Iterable<*>): JavaExecSpec {
        val list = temporaryDir.resolve("archives.txt")
        list.writeText(pluginArchives.files.joinToString("\n") { it.path })
        val archive = archiveFile.get().asFile.path
        check(args.count { it == archive } == 1) { "Expected one plugin archive in $args" }
        return super.args(args.map { if (it == archive) "@$list" else it })
    }

    override fun exec() {
        val reports = verificationReportsDirectory.get().asFile
        // A verdict from an earlier run must not stand in for a missing one.
        reports.deleteRecursively()
        super.exec()
        val verdicts = reports.walk().count { it.name == "verification-verdict.txt" }
        val expected = pluginArchives.files.size * ides.files.size
        check(verdicts == expected) { "Expected $expected verdicts in $reports, found $verdicts" }
    }
}

val verifyArchives =
    tasks.register<VerifyArchivesTask>("verifyArchives") {
        pluginArchives.from(archives.values)
        archiveFile.set(archives.getValue(host))
        verificationReportsDirectory.set(layout.buildDirectory.dir("reports/verifier"))
    }
tasks.named<VerifyPluginTask>("verifyPlugin") {
    // Point away from the unused base buildPlugin task, whose dependencies still run when disabled.
    archiveFile.set(archives.getValue(host))
    enabled = false
    dependsOn(verifyArchives)
}

fun inspectJar(
    file: File,
    variant: String,
) {
    ZipFile(file).use { jar ->
        val probeClass = Regex("""io/github/litlupe/(Editor|Settings|Notification)Probe(\$.*)?\.class""")
        check(
            jar.entries().asSequence().none {
                probeClass.matches(it.name) || "node_modules/" in it.name || "server/" in it.name ||
                    it.name.endsWith(".js") || it.name.substringAfterLast('/').substringBefore('.') == "tsc"
            },
        ) { "Unexpected server or UI test files in $file" }
        if (file.name.endsWith("-searchableOptions.jar")) return
        val descriptor = checkNotNull(jar.getEntry("META-INF/plugin.xml")) { "Missing plugin.xml in $file" }
        val xml = jar.getInputStream(descriptor).bufferedReader().use { it.readText() }
        check("<id>io.github.litlupe</id>" in xml && "<version>$version-$variant</version>" in xml)
        val dependencies = Regex("""<depends>com\.intellij\.modules\.((?:os|arch)\.[^<]+)</depends>""")
        val expected = setOf("os.${variant.substringBefore('-')}", "arch.${variant.substringAfter('-')}")
        check(dependencies.findAll(xml).map { it.groupValues[1] }.toSet() == expected) { "Wrong target in $file" }
    }
}

tasks.register("inspectZip") {
    dependsOn("buildPluginVariants")
    val pluginName = "litlupe-${project.version}"
    doLast {
        val modules = "litlupe/server/node_modules"
        for ((target, archive) in archives) {
            val variant = target.replaceFirst('_', '-')
            val native = "$modules/@typescript/typescript-${platforms.getValue(target)}"
            val files = mutableSetOf<String>()
            zipTree(archive).visit {
                if (!isDirectory) {
                    check(files.add(path)) { "Duplicate $path" }
                    if (path == "$native/lib/tsc") check(permissions.toUnixNumeric() == "755".toInt(8))
                    if (!path.startsWith("litlupe/server/")) {
                        check(
                            path == "litlupe/lib/$pluginName.jar" ||
                                path == "litlupe/lib/$pluginName-searchableOptions.jar",
                        )
                        inspectJar(file, variant)
                    }
                }
            }
            check("litlupe/lib/$pluginName.jar" in files)
            check(files.none { "/." in it || "/@litlupe/ts-plugin/" in it })
            check("$modules/@litlupe/language-server/lib/cli.js" in files)
            check("$modules/typescript/lib/typescript.js" in files)
            check("$modules/typescript-7.1/dist/api/sync/api.js" in files)
            check("$modules/typescript-7.1/litlupe-platform.json" in files)
            check(files.filter { "/@typescript/typescript-" in it }.all { it.startsWith("$native/") })
            for (file in listOf("package.json", "NOTICE.txt", "LICENSE", "lib/lib.d.ts", "lib/tsc")) {
                check("$native/$file" in files) { "Missing $file for $target" }
            }
        }
    }
}

// The packed consumer script supplies a fresh installation and tests stdio through this resolution.
tasks.register<JavaExec>("resolvePackedServer") {
    dependsOn("testClasses")
    classpath = sourceSets.test.get().run { runtimeClasspath + compileClasspath }
    mainClass.set("io.github.litlupe.PackedServerKt")
    argumentProviders.add(
        CommandLineArgumentProvider {
            listOf(
                requireNotNull(
                    providers.gradleProperty("packedRoot").orNull,
                ) { "Pass -PpackedRoot=<installed consumer>" },
            )
        },
    )
}

// A test-only plugin lets Driver inspect highlights and interact with Swing on IDEA's EDT.
val uiProbe =
    sourceSets.create("uiProbe") {
        compileClasspath = sourceSets.main.get().run { compileClasspath + output }
    }
val uiProbeJar =
    tasks.register<Jar>("uiProbeJar") {
        from(uiProbe.output.classesDirs)
        // processResources replaces all plugin.xml files with the production descriptor.
        from("src/uiProbe/resources")
        archiveClassifier.set("ui-probe")
    }

val uiIdePreview = providers.gradleProperty("uiIdePreview").orNull?.takeIf { it.isNotBlank() }
val uiIdeVersion = uiIdePreview?.substringAfter('-') ?: "2026.3.2"
// Keep the opened project outside the checkout, including its node_modules and VCS roots.
val fixtureDir = File(System.getProperty("java.io.tmpdir"), "litlupe-ide-${UUID.randomUUID()}")
val cleanIdeFixture =
    tasks.register<Delete>("cleanIdeFixture") {
        delete(fixtureDir)
        mustRunAfter("testLitLupeUi")
    }
val releaseZip = providers.gradleProperty("releaseZip").orNull?.let { file(it).absoluteFile }
val serverVersion = providers.gradleProperty("serverVersion").orNull
require((releaseZip == null) == (serverVersion == null)) { "Supply both -PreleaseZip and -PserverVersion" }

val uiTimings = file("build/ide-e2e-timings.tsv")
val prepareIdeFixture =
    tasks.register<Exec>("prepareIdeFixture") {
        dependsOn(buildServer)
        workingDir = rootDir.parentFile
        commandLine("bash", "scripts/prepare-ide-fixture.sh", fixtureDir)
        if (releaseZip != null) {
            args(releaseZip, requireNotNull(serverVersion))
        }
        lateinit var start: TimeMark
        doFirst {
            uiTimings.parentFile.mkdirs()
            uiTimings.writeText(listOf("scope", "operation", "elapsed_ms").joinToString("\t", postfix = "\n"))
            start = TimeSource.Monotonic.markNow()
        }
        doLast {
            val ms = start.elapsedNow().inWholeMilliseconds
            logger.lifecycle("IDE E2E [Suite] Prepare fixture: $ms ms")
            uiTimings.appendText(listOf("Suite", "Prepare fixture", ms).joinToString("\t", postfix = "\n"))
        }
        finalizedBy(cleanIdeFixture)
    }
intellijPlatformTesting.testIdeUi.register("testLitLupeUi") {
    // Use the build SDK for the harness. Starter downloads the IDE selected below.
    task {
        dependsOn("inspectZip", uiProbeJar, prepareIdeFixture)
        if (releaseZip != null) {
            systemProperty("litlupe.release.zip", fixtureDir.resolve("release.zip"))
        }
        systemProperty("litlupe.build.zip", archives.getValue(host).get().asFile)
        systemProperty("litlupe.ide.version", uiIdeVersion)
        systemProperty("litlupe.ide.channel", uiIdePreview?.substringBefore('-') ?: "release")
        systemProperty("litlupe.fixture", fixtureDir.resolve("project"))
        systemProperty("litlupe.timings", uiTimings)
        systemProperty(
            "litlupe.probe",
            uiProbeJar
                .get()
                .archiveFile
                .get()
                .asFile,
        )
        outputs.upToDateWhen { false }
        // Open the standalone startup fixture first, even when Gradle discovers classes alphabetically.
        systemProperty("junit.jupiter.testclass.order.default", "org.junit.jupiter.api.ClassOrderer\$OrderAnnotation")
        systemProperty("junit.jupiter.execution.parallel.enabled", "false")
        maxParallelForks = 1
        testLogging.showStandardStreams = true
    }
}

// Realize the custom suite so ktlint sees its Kotlin sources even when no IDE test runs.
tasks.getByName("testLitLupeUi")

dependencies {
    "testLitLupeUiImplementation"(kotlin("stdlib"))
    "testLitLupeUiImplementation"("org.junit.jupiter:junit-jupiter:6.1.3")
    "testLitLupeUiImplementation"("org.kodein.di:kodein-di-jvm:7.33.0")
    "testLitLupeUiRuntimeOnly"("org.junit.platform:junit-platform-launcher")
    "testLitLupeUiRuntimeOnly"("junit:junit:4.13.2")
}
