# LitLupe for IntelliJ

LitLupe connects IntelliJ IDEA Ultimate and WebStorm to the project-local `@litlupe/language-server` over LSP for Lit template diagnostics, completion, navigation, rename and quick fixes. The plugin declares compatibility from 2026.1.4 through 2027.1 (`271.*`). Support for 2027.1 is provisional. See the [setup and configuration guide](../README.md#editor-setup).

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

On pull requests and pushes to `main`, [IntelliJ CI](../.github/workflows/intellij.yml) runs Kotlin checks and unit tests, verifies the plugin against the latest supported versions of IDEA and WebStorm and runs advisory editor tests on IDEA. For the full compatibility matrix, select **Actions → LitLupe IntelliJ → Run workflow** on GitHub.

From the repository root, run `pnpm build && LITLUPE_TEST_BRIDGE=1 pnpm test:packed` to verify Kotlin server discovery against fresh npm and pnpm consumer installations.

`./gradlew buildPlugin` writes the unsigned ZIP to `build/distributions/`, which can be installed in an isolated IDE profile via **Install Plugin from Disk**.

### Protocol extensions

The bridge advertises `experimental.litlupe = 1`. Servers may send `litlupe/project` notifications (config path, active backend, effective settings, and rule defaults) and `litlupe/compilerBackendFallback` notifications. Clients without the extension keep standard LSP functionality.

### Editor end-to-end tests

Requires macOS or Linux with a graphical session, JDK 25, the [workspace toolchain](../README.md#development), and disk space for the downloaded IDEA distribution (several GB on the first run). Run `pnpm install` first.

From the repository root, run all editor scenarios on IDEA 2026.3.2 (separate from `pnpm check` and `./gradlew test`):

```sh
pnpm test:ide
```

On each IntelliJ workflow run, CI also checks JetBrains' release feed for the newest Linux EAP or RC build ahead of the latest stable IDEA release. Both the plugin and the preview selector use `maxIdeBranch` in [gradle.properties](./gradle.properties) as the upper compatibility limit. When a matching preview is available, CI runs the same advisory suite in a separate job. If the lookup fails, CI warns and runs only the pinned stable target.

To reproduce a preview run from this directory, pass the target shown in the job name to `./gradlew testLitLupeUi -PuiIdePreview=<channel>-<build>`, using `eap` or `rc` and the full numeric build number.

On headless Linux:

```sh
xvfb-run -a -s '-screen 0 1920x1080x24' pnpm test:ide
```

To run a single scenario (`StartupTest`, `NavigationTest`, `CompletionTest`, `QuickFixTest`, `MissingImportTest`, `EventListenerTest`, `BindingDeclarationTest`, or `RenameTest`), run from this directory:

```sh
./gradlew testLitLupeUi --tests '*EventListenerTest'
```

By default the suite builds the unsigned plugin ZIP, packs the language server and its dependencies, and starts one isolated IDEA instance. The scenarios run sequentially. Startup uses the fresh npm consumer at the project root. Each other scenario has its own source tree, configuration and local server installation, with dependencies resolved from the root.

The harness waits for edited documents before saving and checks every scenario's source tree at each save and at scenario boundaries. If an edit fails, the report records the differing files under the affected fixture's name. Later scenarios still catch new writes to that fixture. Each scenario must start with its own original files.

The harness closes the project and waits for the server and compiler processes to exit before quitting IDEA. A shutdown failure fails the suite even if every editor action passed.

Use separate checkouts for concurrent runs. Tests that interact with popups bring the test window to the foreground.

- **Reports**: `build/reports/tests/testLitLupeUi/index.html` and `build/test-results/testLitLupeUi/`.
- **Build preparation** uses Gradle's build cache. The editor job also caches the build SDK layout index. Each run still prepares a fresh fixture and runs the editor scenarios. Download `ide-e2e-gradle-profile-<target>` from GitHub Actions to inspect task durations and cache hits, or run `pnpm test:ide --profile` locally and open the HTML report under `build/reports/profile/`.
- **Timings** appear in the GitHub Actions run summary for each IDEA target. Shared setup, initial indexing and shutdown are separate from scenario totals. The columns sum repeated editor readiness checks, backend waits, interactions, diagnostics and saves within a scenario. They measure time spent waiting and interacting with IDEA, so background work can overlap. For individual operations in milliseconds, download the `ide-e2e-timings-<target>` artifact or open `build/ide-e2e-timings.tsv` locally. Each run replaces the local file.
- **Failure artifacts** include action traces, editor snapshots and diffs under `build/ide-e2e-results/<test>-<id>/`. The shared IDEA logs and screenshots go under `build/ide-e2e-results/IDEA-<id>/`. Screenshots may include the full display. Review them before sharing.
- **Interrupted downloads**: remove the affected entry under `build/ui/out/ide-tests/` and rerun (`./gradlew clean` removes all downloaded IDEs and local reports).

## Distribution

Derived from the archived `lit-intellij` project (including the Gradle wrapper and its original notices).

Gradle publishing is blocked because it can fall back to an unsigned build. Upload the exact tested ZIP manually.

### Sign a reviewed build on macOS

Use a clean checkout of the intended release commit. Update the independent version and change notes in `build.gradle.kts` before committing. From this directory, set `JAVA_HOME` to JDK 25 and use OpenSSL 3 or later.

```sh
git rev-parse HEAD
./gradlew check inspectZip
unsigned=build/distributions/litlupe-1.0.1.zip
shasum -a 256 "$unsigned"
```

Review the archive and record its SHA-256 with the commit. Pass that digest explicitly to the standalone signer, replacing the example placeholder.

```sh
./release.sh sign "$unsigned" "REVIEWED_SHA256"
```

The signer checks the SHA-256 of the certificate, the input archive and JetBrains Marketplace ZIP Signer 0.1.45. It reads `private.pem` (encrypted) and `chain.crt` from `~/Library/Application Support/LitLupe/signing/`. The macOS Keychain service `io.github.litlupe.intellij.signing`, account `release`, supplies the password to OpenSSL. The decrypted key travels through a pipe to the signer. Gradle receives no signing credentials. The script verifies the signature before writing the adjacent `-signed.zip` and refuses to overwrite an existing file.

### Test a signed ZIP with a public npm release

Use the [editor test prerequisites](#editor-end-to-end-tests) and the original build environment, including OS and JDK patch version. JAR manifests contain these values. Verification requires only the public certificate, which can also be supplied via `LITLUPE_CERTIFICATE`. The script downloads the signer from Maven Central unless `LITLUPE_ZIP_SIGNER` points to a local copy. The same pinned hashes apply in both cases.

```sh
signed=build/distributions/litlupe-1.0.1-signed.zip
./gradlew testLitLupeUi "-PreleaseZip=$signed" -PserverVersion=1.0.3
./release.sh verify "$signed"
```

Supply both properties together. The startup test checks the implicit closure diagnostic introduced in 1.0.3. The runner verifies a copy of the signed ZIP, installs it in an isolated IDEA profile, compares its installed files with the checkout build and runs the same editor scenarios against the exact published server version. Each scenario records the archive digest, npm sources and package integrity in `versions.txt`. Compare the final verified digest with that record before uploading. The harness uses JetBrains Starter and does not exercise the plugin manager trust dialog.
