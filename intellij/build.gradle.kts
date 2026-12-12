import java.util.zip.ZipFile

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.3.21"
    id("org.jetbrains.intellij.platform") version "2.19.0"
}

group = "io.github.litlupe"
version = "1.0.0"

kotlin {
    jvmToolchain(21)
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
                    it.name.contains("node_modules/") || it.name.contains("server/") ||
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
