# LitLupe for IntelliJ

IntelliJ IDEA Ultimate and WebStorm plugin (2026.1.4–2026.3) that connects projects with `@litlupe/language-server` over LSP and provides HTML, SVG, and CSS language injection for `lit` templates. See the [setup and configuration guide](../README.md#editor-setup).

The plugin is versioned independently from the npm packages. Its ZIP contains only the Kotlin bridge and IDE resources; each project supplies `@litlupe/language-server` and Node.js 24 or 26 on Linux or macOS.

## Development

Run from this directory using JDK 25 (Gradle resolves the Java 21 compilation toolchain and the 2026.1.4 SDK):

```sh
./gradlew test inspectZip
./gradlew verifyPlugin -PverifyIde=current
./gradlew runIde --args="/absolute/path/to/trusted/project"
```

Pass a comma-separated list to `-PverifyIde` to verify additional IDE targets (see the CI matrix in [`intellij.yml`](../.github/workflows/intellij.yml)).

From the repository root, run `pnpm build && LITLUPE_TEST_BRIDGE=1 pnpm test:packed` to verify Kotlin server discovery against fresh npm and pnpm consumer installations.

`./gradlew buildPlugin` writes the unsigned ZIP to `build/distributions/`, which can be installed in an isolated IDE profile via **Install Plugin from Disk**.

### Protocol extensions

The bridge advertises `experimental.litlupe = 1`. Servers may send `litlupe/project` notifications (config path, active backend, effective settings, and rule defaults) and `litlupe/compilerBackendFallback` notifications. Clients without the extension keep standard LSP functionality.

## Distribution

Derived from the archived `lit-intellij` project (including the Gradle wrapper and its original notices).

CI builds an unsigned archive. Signing and publishing read credentials strictly from environment variables:

- **Sign & verify**: set `CERTIFICATE_CHAIN_FILE` (or `CERTIFICATE_CHAIN`), `PRIVATE_KEY_FILE` (or `PRIVATE_KEY`), and `PRIVATE_KEY_PASSWORD`, then run `./gradlew signPlugin verifyPluginSignature`. Output: `build/distributions/litlupe-<version>-signed.zip`.
- **Publish**: update `changeNotes` in `build.gradle.kts`, set `PUBLISH_TOKEN`, and run `./gradlew publishPlugin`.
