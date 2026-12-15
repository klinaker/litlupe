# LitLupe for IntelliJ

LitLupe connects IntelliJ IDEA Ultimate and WebStorm (2026.1.4–2026.3) to the project-local `@litlupe/language-server` over LSP for Lit template diagnostics, completion, navigation, rename and quick fixes. See the [setup and configuration guide](../README.md#editor-setup).

The plugin is versioned independently from the npm packages. Its ZIP contains only the Kotlin bridge and IDE resources; each project supplies `@litlupe/language-server` and Node.js 24 or 26 on Linux or macOS.

## Development

Run from this directory using JDK 25 (Gradle resolves the Java 21 compilation toolchain and the 2026.1.4 SDK):

```sh
./gradlew check inspectZip
./gradlew verifyPlugin -PverifyIde=current
./gradlew runIde --args="/absolute/path/to/trusted/project"
```

`./gradlew check` runs unit tests, ktlint and Detekt. Kotlin compilation treats warnings as errors. Both tools check the editor test sources without starting the IDE. Run `./gradlew ktlintFormat` to format Kotlin sources and Gradle scripts with four spaces per indentation level.

`current` selects the build SDK (IDEA 2026.1.4). Pass a comma-separated list to `-PverifyIde` to verify additional IDE targets.

On pull requests and pushes to `main`, [IntelliJ CI](../.github/workflows/intellij.yml) runs Kotlin checks and unit tests, verifies the plugin against the latest supported versions of IDEA and WebStorm and runs advisory editor tests on IDEA. For the full compatibility matrix and bridge checks, select **Actions → LitLupe IntelliJ → Run workflow** on GitHub.

From the repository root, run `pnpm build && LITLUPE_TEST_BRIDGE=1 pnpm test:packed` to verify Kotlin server discovery against fresh npm and pnpm consumer installations.

`./gradlew buildPlugin` writes the unsigned ZIP to `build/distributions/`, which can be installed in an isolated IDE profile via **Install Plugin from Disk**.

### Protocol extensions

The bridge advertises `experimental.litlupe = 1`. Servers may send `litlupe/project` notifications (config path, active backend, effective settings, and rule defaults) and `litlupe/compilerBackendFallback` notifications. Clients without the extension keep standard LSP functionality.

### Editor end-to-end tests

Requires macOS or Linux with a graphical session, JDK 25, the [workspace toolchain](../README.md#development), and disk space for the downloaded IDEA distribution (several GB on the first run). Run `pnpm install` first.

From the repository root, run all editor scenarios (separate from `pnpm check` and `./gradlew test`):

```sh
pnpm test:ide
```

On headless Linux:

```sh
xvfb-run -a -s '-screen 0 1920x1080x24' pnpm test:ide
```

To run a single scenario (`StartupTest`, `NavigationTest`, `CompletionTest`, `QuickFixTest`, `EventListenerTest`, `BindingDeclarationTest`, or `RenameTest`), run from this directory:

```sh
./gradlew testLitLupeUi --tests '*EventListenerTest'
```

Each invocation builds the unsigned plugin ZIP, packs the language server and its dependencies, and starts one isolated IDEA instance. The scenarios run sequentially. Startup uses the fresh npm consumer at the project root. Each other scenario has its own source tree, configuration and local server installation, with dependencies resolved from the root.

The harness waits for edited documents before saving and checks every scenario's source tree at each save and at scenario boundaries. If an edit fails, the report records the differing files under the affected fixture's name. Later scenarios still catch new writes to that fixture. Each scenario must start with its own original files.

The harness closes the project and waits for the server and compiler processes to exit before quitting IDEA. A shutdown failure fails the suite even if every editor action passed.

Use separate checkouts for concurrent runs. Tests that interact with popups bring the test window to the foreground.

- **Reports**: `build/reports/tests/testLitLupeUi/index.html` and `build/test-results/testLitLupeUi/`.
- **Failure artifacts** include action traces, editor snapshots and diffs under `build/ide-e2e-results/<test>-<id>/`. The shared IDEA logs and screenshots go under `build/ide-e2e-results/IDEA-<id>/`. Screenshots may include the full display. Review them before sharing.
- **Interrupted downloads**: remove the affected entry under `build/ui/out/ide-tests/` and rerun (`./gradlew clean` removes all downloaded IDEs and local reports).

## Distribution

Derived from the archived `lit-intellij` project (including the Gradle wrapper and its original notices).

The manual bridge job uploads the unsigned ZIP as the `litlupe-unsigned` artifact. Signing and publishing read credentials strictly from environment variables:

- **Sign & verify**: set `CERTIFICATE_CHAIN_FILE` (or `CERTIFICATE_CHAIN`), `PRIVATE_KEY_FILE` (or `PRIVATE_KEY`), and `PRIVATE_KEY_PASSWORD`, then run `./gradlew signPlugin verifyPluginSignature`. Output: `build/distributions/litlupe-<version>-signed.zip`.
- **Publish**: update `changeNotes` in `build.gradle.kts`, set `PUBLISH_TOKEN`, and run `./gradlew publishPlugin`.
