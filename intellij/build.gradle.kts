import org.jetbrains.intellij.platform.gradle.TestFrameworkType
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
version = "1.0.1"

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

tasks.named<JavaExec>("verifyPlugin") {
    javaLauncher.set(javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(25)) })
}

// The platform plugin otherwise falls back to the unsigned ZIP when signing is skipped.
tasks.named("publishPlugin") {
    doFirst { error("Upload the independently verified signed ZIP manually. See intellij/README.md.") }
}

tasks.register("inspectZip") {
    dependsOn("buildPlugin")
    val zip = layout.buildDirectory.file("distributions/litlupe-${project.version}.zip")
    doLast {
        val files = zipTree(zip).files
        check(files.isNotEmpty())
        check(files.all { it.name.startsWith("litlupe") && it.extension == "jar" }) { "Unexpected ZIP entries: $files" }
        files.forEach { jar ->
            ZipFile(jar).use { archive ->
                check(
                    archive.entries().asSequence().none {
                        it.name.endsWith("/EditorProbe.class") || it.name.contains("node_modules/") ||
                            it.name.contains("server/") ||
                            it.name.endsWith(".js") || it.name.substringAfterLast('/').substringBefore('.') == "tsc"
                    },
                )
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
