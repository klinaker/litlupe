# LitLupe for IntelliJ

LitLupe connects IntelliJ IDEA Ultimate and WebStorm to `@litlupe/language-server` over LSP for Lit template diagnostics, completion, navigation, rename and quick fixes. The plugin declares compatibility from 2026.1.4 through 2027.1 (`271.*`). Support for 2027.1 is provisional. See the [setup and configuration guide](../README.md#editor-setup).

The plugin supports **macOS ARM64 (Apple Silicon), Linux ARM64 and Linux x64**. It requires a local Node.js 24 or 26 installation.

The plugin is versioned independently from the npm packages. Starting with plugin 1.1.0, Marketplace selects the build for the IDE’s OS and CPU. Each ZIP includes the server, its runtime dependencies, the TypeScript 6 fallback and one native TypeScript 7.1 compiler.

Trusted projects with a `tsconfig.json` or `jsconfig.json` use the bundle unless a package explicitly declares `@litlupe/language-server`. The nearest declaration wins, including in monorepos. A missing or mismatched installation produces a warning and keeps the pin in effect.

## Performance tracing

With a LitLupe server running, choose **Tools → LitLupe → Start Performance Recording**, reproduce the slowdown and select **Stop Performance Recording**. The notification shows where to find `trace.json`. Open it in Perfetto to inspect the timeline.

For intermittent delays, select **Enable 60s Rolling Trace Buffer** before the problem occurs, then **Save Last 60s Trace** immediately afterwards. The buffer is bounded and may contain less than a minute of activity. Review file paths before sharing a trace.

These actions require plugin 1.2.0 and server 1.1.0 or later. If your project pins an older server, update it or remove the pin to use the bundle.

## Development

Run `pnpm install --frozen-lockfile` at the repository root first. Gradle builds the workspace server and stages a separate production install from the lockfile for the supported platforms. Run from this directory using JDK 25 (Gradle resolves the Java 21 compilation toolchain and the 2026.1.4 SDK):

```sh
./gradlew check inspectZip
./gradlew verifyPlugin -PverifyIde=current
./gradlew runIde --args="/absolute/path/to/trusted/project"
```

`./gradlew check` runs unit tests, ktlint and Detekt. Kotlin compilation treats warnings as errors. Both tools check the editor test sources without starting the IDE. Run `./gradlew ktlintFormat` to format Kotlin sources and Gradle scripts with four spaces per indentation level.

`current` selects the build SDK (IDEA 2026.1.4). Pass a comma-separated list to `-PverifyIde` to verify additional IDE targets. Plugin Verifier checks the generated ZIPs with [`-ignore-os-arch`](https://github.com/JetBrains/intellij-plugin-verifier#available-options) because the SDK can lack the Marketplace platform modules. `inspectZip` checks the OS and architecture dependencies, version suffix, native package, executable permissions and server layout separately.

On pull requests and pushes to `main`, [IntelliJ CI](../.github/workflows/intellij.yml) runs Kotlin checks and unit tests, verifies the plugin against the latest supported versions of IDEA and WebStorm and runs advisory editor tests on IDEA. For the full compatibility matrix, select **Actions → LitLupe IntelliJ → Run workflow** on GitHub.

From the repository root, run `pnpm build && LITLUPE_TEST_BRIDGE=1 pnpm test:packed` to verify Kotlin server discovery against fresh npm and pnpm consumer installations.

`./gradlew inspectZip` builds and checks unsigned archives under `build/distributions/`. For **Install Plugin from Disk**, choose the supported build matching the IDE.

| IDE         | Gradle task for a single build     | ZIP for 1.2.0                    |
| ----------- | ---------------------------------- | -------------------------------- |
| macOS ARM64 | `buildPluginVariants_mac_arm64`    | `litlupe-1.2.0-mac-arm64.zip`    |
| Linux ARM64 | `buildPluginVariants_linux_arm64`  | `litlupe-1.2.0-linux-arm64.zip`  |
| Linux x64   | `buildPluginVariants_linux_x86_64` | `litlupe-1.2.0-linux-x86_64.zip` |

Only the three builds listed above are release candidates. Use `buildPluginVariants` to build all three. The base `buildPlugin` archive lacks a native compiler.

### Protocol extensions

The bridge advertises `experimental.litlupe = 1`. Servers may send `litlupe/project` notifications (config path, active backend, effective settings, and rule defaults) and `litlupe/compilerBackendFallback` notifications. Clients without the extension keep standard LSP functionality.

### Editor end-to-end tests

Requires a [supported platform](#development) with a graphical session, JDK 25, the [workspace toolchain](../README.md#development), and disk space for the downloaded IDEA distribution (several GB on the first run). Run `pnpm install` first.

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

To run a single scenario from this directory, filter by class name.

```sh
./gradlew testLitLupeUi --tests '*EventListenerTest'
```

| Scenario                 | What the editor checks                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StartupTest`            | Automatic startup, diagnostic tooltip text and a root event typo shared with `SettingsUiTest`                                                                                   |
| `SettingsUiTest`         | Apply and reset event severity overrides across two open editors, restart servers, toggle automatic startup in Settings and apply quick fixes in both files                     |
| `BrokenPinTest`          | Warn on a mismatched nested server pin without bundled takeover, preserve parent diagnostics and recover automatically after repairing `package.json` via VFS                   |
| `CompilerFallbackTest`   | Warn once on ES5 fallback to TypeScript 6, open Settings from the notification, open `.litluperc.json`, apply a fix and stay quiet for explicit TypeScript 6                    |
| `CssInjectionTest`       | Verify multiline CSS injection, exact `colour` diagnostic range around interpolation without native errors, clear on edit and restore on Undo                                   |
| `NavigationTest`         | Quick Documentation on tag and property, Go to Declaration from tags (including after interpolation) and properties, and native Go to Declaration/Rename inside `${before}`     |
| `CompletionTest`         | Accept a property from the completion popup                                                                                                                                     |
| `QuickFixTest`           | Correct a property, add the `?` modifier and change one pair of tag names through Context Actions, including Undo and Redo                                                      |
| `MissingImportTest`      | Import a component from the suggested module                                                                                                                                    |
| `EventListenerTest`      | Correct an event and check native warnings while typing and undoing a second expression. The analyzer is configured for `html` and `view`. Native inspection also covers `svg`. |
| `BindingDeclarationTest` | Apply and undo cross-file edits while preserving an unsaved line in the destination                                                                                             |
| `RenameTest`             | Reject a collision, cancel a read-only prompt and rename across files from opening and closing tags, including after interpolation                                              |

By default the suite installs the unsigned variant matching the Gradle JVM’s OS and architecture, packs the language server and its dependencies, and starts one isolated IDEA instance. The scenarios run sequentially. Startup uses the bundled server at the project root, even though the fixture has an undeclared server in `node_modules`. Each other scenario has its own source tree, configuration and local server installation, with dependencies resolved from the root.

The harness waits for edited documents before saving and checks every scenario's source tree and shared configuration at each save and at scenario boundaries. The report records unexpected source edits under the affected fixture's name and shared configuration changes under `config/`. The harness restores changed or deleted configuration files in the disposable fixture before the next scenario. Later scenarios still catch new writes to that fixture. Each scenario must start with its own original files.

The Settings scenario runs immediately after startup in the full suite. It checks that changing rule severities keeps the same server processes, that old servers and compilers exit on restart or disable, and that each installation recovers with one client and one server. It restores automatic startup and inherited settings before the other scenarios run. Keep the [CI scenario list](../scripts/ide_e2e_summary.py) in sync with test method names.

Startup, Settings and broken-pin recovery share open editors. Before each independent scenario, the harness closes the previous editors and waits for LitLupe servers and compilers to exit so the project stays below IDEA’s ten-client limit. The isolated profile disables automatic saves on idle and focus loss to preserve unsaved edits across dialogs.

The harness closes the project and waits for the remaining server and compiler processes to exit before quitting IDEA. A shutdown failure fails the suite even if every editor action passed.

Use separate checkouts for concurrent runs. Tests that interact with popups bring the test window to the foreground.

- **Reports**: `build/reports/tests/testLitLupeUi/index.html` and `build/test-results/testLitLupeUi/`.
- **Build preparation** uses Gradle's build cache. The editor job also caches the build SDK layout index. Each run still prepares a fresh fixture and runs the editor scenarios. Download `ide-e2e-gradle-profile-<target>` from GitHub Actions to inspect task durations and cache hits, or run `pnpm test:ide --profile` locally and open the HTML report under `build/reports/profile/`.
- **Timings** appear in the GitHub Actions run summary for each IDEA target. Shared setup, initial indexing and shutdown are separate from scenario totals. The columns sum repeated editor readiness checks, backend waits, interactions, diagnostics and saves within a scenario. They measure time spent waiting and interacting with IDEA, so background work can overlap. For individual operations in milliseconds, download the `ide-e2e-timings-<target>` artifact or open `build/ide-e2e-timings.tsv` locally. Each run replaces the local file.
- **Failure artifacts** include action traces, editor snapshots and diffs under `build/ide-e2e-results/<test>-<id>/`. The shared IDEA logs and screenshots go under `build/ide-e2e-results/IDEA-<id>/`. Screenshots may include the full display. Review them before sharing.
- **Interrupted downloads**: remove the affected entry under `build/ui/out/ide-tests/` and rerun (`./gradlew clean` removes all downloaded IDEs and local reports).

## Distribution

Derived from the archived `lit-intellij` project (including the Gradle wrapper and its original notices).

Gradle publishing is blocked because it can fall back to an unsigned build. Manually upload each of the three verified, signed ZIPs as a separate update under the same plugin ID, `io.github.litlupe`.

### Coordinated native release

Use the [manual workflow](../.github/workflows/release_intellij.yml) and [coordinator](../scripts/release_intellij.py) from the repository root on the configured Apple Silicon signing Mac. Use Python 3.11+, GitHub CLI, JDK 25, OpenSSL 3 and the project pnpm version. Start with a clean checkout of the verified commit on main. Set `manifest` to the verified public npm release manifest. For a plugin-only release the server manifest may come from an earlier commit.

```sh
python3 scripts/release_intellij.py prepare
gh workflow run release_intellij.yml --repo klinaker/litlupe --ref main \
  -f commit="$(git rev-parse HEAD)" -f manifest="$(cat "$manifest")"
```

Set `attempt` to the returned run ID and attempt number separated by a slash, e.g. `12345/1`. Linux hosts wait about 33 minutes after uploading. Once both unsigned artifacts are available, compare the review output to the host digests and set `reviewed` to the SHA-256 of the entire reviewed JSON file.

```sh
python3 scripts/release_intellij.py status "$attempt"
python3 scripts/release_intellij.py review "$attempt" --manifest "$manifest"
python3 scripts/release_intellij.py sign "$attempt" --reviewed "$reviewed"
```

Review compares file paths, modes and contents, ignoring ZIP container metadata and only the main JAR manifest’s host-specific `Build-OS` and `Build-JVM` lines. Signing calls the pinned local signer. The public certificate and signed Linux archives travel in a temporary Git tree at `refs/litlupe/signed/<run>/<attempt>` without any commit. Treat the files as public even after cleanup. The same runners verify signatures and installed files and run signed acceptance against the manifest’s exact public server. The Mac tests its own signed build locally.

Use `status` to inspect the attempt. Repeat `sign` with the same review hash for interrupted signing while the hosts are running. It verifies existing files. After transfer, `resume` repeats only Mac acceptance. Wait for both Linux jobs and local acceptance before delivery. Use `cleanup` after handoff or a failed run to delete only that attempt’s matching transfer ref and workflow artifacts.

```sh
python3 scripts/release_intellij.py deliver "$attempt"
python3 scripts/release_intellij.py cleanup "$attempt"
```

Delivery verifies each host’s evidence and copies matching signed ZIPs to `~/Downloads` without overwriting different files. Retain the local reports under `~/.local/state/litlupe/intellij/<plugin-version>/`. The owner submits the ZIPs to Marketplace.

### Build on each target and sign on macOS

Use a clean checkout of the intended release commit. Update the independent version and change notes in `build.gradle.kts` before committing. Set `JAVA_HOME` to JDK 25. For signed editor tests, build each variant on its test host because the JAR records the build OS, CPU and JDK. From this directory, select the host ZIP as in this Apple Silicon example.

```sh
git rev-parse HEAD
./gradlew check inspectZip
unsigned=build/distributions/litlupe-1.2.0-mac-arm64.zip
shasum -a 256 "$unsigned"
```

Review each archive and record its own SHA-256 with the commit. Transfer the reviewed ZIPs to the signing Mac with OpenSSL 3 or later. Set `unsigned` to the corresponding file and pass its recorded digest explicitly to the standalone signer, replacing the example placeholder.

```sh
./release.sh sign "$unsigned" "REVIEWED_SHA256"
```

The signer checks the SHA-256 of the certificate, the input archive and JetBrains Marketplace ZIP Signer 0.1.45. It reads `private.pem` (encrypted) and `chain.crt` from `~/Library/Application Support/LitLupe/signing/`. The macOS Keychain service `io.github.litlupe.intellij.signing`, account `release`, supplies the password to OpenSSL. The decrypted key travels through a pipe to the signer. Gradle receives no signing credentials. The script verifies the signature before writing the adjacent `-signed.zip` and refuses to overwrite an existing file.

### Test a signed ZIP with a public npm release

Return each signed ZIP to its original build host with the [editor test prerequisites](#editor-end-to-end-tests). Verification requires only the public certificate, which can also be supplied via `LITLUPE_CERTIFICATE`. The script downloads the signer from Maven Central unless `LITLUPE_ZIP_SIGNER` points to a local copy. The same pinned hashes apply in both cases.

```sh
signed=build/distributions/litlupe-1.2.0-mac-arm64-signed.zip
./gradlew testLitLupeUi "-PreleaseZip=$signed" -PserverVersion=1.1.0
./release.sh verify "$signed"
```

Supply both properties together and test each signed ZIP on its matching platform. Use server 1.0.4 or later for the getter and setter quick fix checked by `BindingDeclarationTest`. The runner verifies a copy of the signed ZIP, installs it in an isolated IDEA profile, compares its installed files byte for byte with the corresponding unsigned variant from the checkout and runs startup against the bundle and the remaining scenarios against the exact published server version. Each scenario records the archive digest, npm sources and package integrity in `versions.txt`. Compare the final verified digest with that record before uploading. The harness uses JetBrains Starter and does not exercise the plugin manager trust dialog.
