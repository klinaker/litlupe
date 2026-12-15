import java.util.UUID
import java.util.zip.ZipFile
import org.jetbrains.intellij.platform.gradle.TestFrameworkType

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.5.0"
    id("org.jetbrains.intellij.platform") version "2.20.1"
}

group = "io.github.litlupe"
version = "1.0.0"

kotlin {
    jvmToolchain(21)
    sourceSets.configureEach {
        if (name == "test" || name == "testLitLupeUi") kotlin.srcDir("src/ideFixtures/kotlin")
    }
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
            untilBuild = "263.*"
        }
        changeNotes = """
            <h3>1.0.0</h3>
            <ul>
                <li>First release of the LitLupe bridge. Starts the project-local <code>@litlupe/language-server</code> over LSP for Lit template diagnostics, completion, hover, definitions, rename and quick fixes.</li>
                <li>Discovers the server from the nearest package that declares it, including nested packages in monorepos. Supports npm, pnpm and Yarn with <code>node_modules</code>.</li>
                <li>HTML, SVG and CSS injection for <code>lit</code> <code>html</code>, <code>svg</code> and <code>css</code> tagged templates, independent of the server.</li>
                <li>Settings under <b>Languages &amp; Frameworks | LitLupe</b> for automatic startup, injection, restart and local overrides of the shared <code>.litluperc.json</code> configuration.</li>
                <li>Notifies when the server falls back from the TypeScript 7.1 backend to TypeScript 6.</li>
                <li>Replaces the <code>com.jackolope.lit</code> plugin. Disable it before enabling LitLupe.</li>
            </ul>
        """.trimIndent()
    }

    // Release credentials come from the environment and are never committed. The *_FILE variants suit local
    // signing; the inline variants suit CI secrets. Set one of each pair.
    signing {
        certificateChain = providers.environmentVariable("CERTIFICATE_CHAIN")
        certificateChainFile = providers.environmentVariable("CERTIFICATE_CHAIN_FILE").map { layout.projectDirectory.file(it) }
        privateKey = providers.environmentVariable("PRIVATE_KEY")
        privateKeyFile = providers.environmentVariable("PRIVATE_KEY_FILE").map { layout.projectDirectory.file(it) }
        password = providers.environmentVariable("PRIVATE_KEY_PASSWORD")
    }

    publishing {
        token = providers.environmentVariable("PUBLISH_TOKEN")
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

// verifyPluginSignature reads the signed ZIP without declaring the dependency, which Gradle 9 rejects.
tasks.named("verifyPluginSignature") {
    dependsOn("signPlugin")
}

tasks.register("inspectZip") {
    dependsOn("buildPlugin")
    doLast {
        val zip = layout.buildDirectory.file("distributions/litlupe-${project.version}.zip").get().asFile
        val files = zipTree(zip).files
        check(files.isNotEmpty())
        check(files.all { it.name.startsWith("litlupe") && it.extension == "jar" }) { "Unexpected ZIP entries: $files" }
        files.forEach { jar ->
            ZipFile(jar).use { archive ->
                check(archive.entries().asSequence().none {
                    it.name.endsWith("/EditorProbe.class") || it.name.contains("node_modules/") || it.name.contains("server/") ||
                        it.name.endsWith(".js") || it.name.substringAfterLast('/').substringBefore('.') == "tsc"
                })
            }
        }
    }
}

// The packed consumer script supplies a fresh installation and tests stdio through this resolution.
tasks.register<JavaExec>("resolvePackedServer") {
    dependsOn("testClasses")
    classpath = sourceSets.test.get().run { runtimeClasspath + compileClasspath }
    mainClass.set("io.github.litlupe.PackedServerKt")
    argumentProviders.add(CommandLineArgumentProvider {
        listOf(requireNotNull(providers.gradleProperty("packedRoot").orNull) { "Pass -PpackedRoot=<installed consumer>" })
    })
}

// A test-only plugin lets Driver inspect highlights and interact with Swing on IDEA's EDT.
val uiProbe = sourceSets.create("uiProbe") {
    compileClasspath = sourceSets.main.get().run { compileClasspath + output }
}
val uiProbeJar = tasks.register<Jar>("uiProbeJar") {
    from(uiProbe.output.classesDirs)
    // processResources replaces all plugin.xml files with the production descriptor.
    from("src/uiProbe/resources")
    archiveClassifier.set("ui-probe")
}

val uiIdeVersion = "2026.3.1"
// Keep the opened project outside the checkout, including its node_modules and VCS roots.
val fixtureDir = File(System.getProperty("java.io.tmpdir"), "litlupe-ide-${UUID.randomUUID()}")
val cleanIdeFixture = tasks.register<Delete>("cleanIdeFixture") {
    delete(fixtureDir)
    mustRunAfter("testLitLupeUi")
}
val prepareIdeFixture = tasks.register<Exec>("prepareIdeFixture") {
    workingDir = rootDir.parentFile
    commandLine("bash", "scripts/prepare-ide-fixture.sh", fixtureDir)
    finalizedBy(cleanIdeFixture)
}
intellijPlatformTesting.testIdeUi.register("testLitLupeUi") {
    version = uiIdeVersion
    task {
        dependsOn("inspectZip", uiProbeJar, prepareIdeFixture)
        systemProperty("litlupe.ide.version", uiIdeVersion)
        systemProperty("litlupe.fixture", fixtureDir.resolve("project"))
        systemProperty("litlupe.probe", uiProbeJar.get().archiveFile.get().asFile)
        outputs.upToDateWhen { false }
        // Open the standalone startup fixture first, even when Gradle discovers classes alphabetically.
        systemProperty("junit.jupiter.testclass.order.default", "org.junit.jupiter.api.ClassOrderer\$OrderAnnotation")
        systemProperty("junit.jupiter.execution.parallel.enabled", "false")
        maxParallelForks = 1
        testLogging.showStandardStreams = true
    }
}

// The testing extension creates the dedicated suite's configurations lazily.
configurations.configureEach {
    if (name == "testLitLupeUiImplementation") {
        project.dependencies.add(name, project.dependencies.kotlin("stdlib"))
        project.dependencies.add(name, "org.junit.jupiter:junit-jupiter:6.1.3")
        project.dependencies.add(name, "org.kodein.di:kodein-di-jvm:7.33.0")
    }
    if (name == "testLitLupeUiRuntimeOnly") {
        project.dependencies.add(name, "org.junit.platform:junit-platform-launcher")
        project.dependencies.add(name, "junit:junit:4.13.2")
    }
}
