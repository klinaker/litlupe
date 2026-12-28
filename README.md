# LitLupe

Type checking and language intelligence for Lit templates and Web Components. Requires Node.js 24 or 26 on Linux or macOS (Apple Silicon).

LitLupe builds on [JackRobards’ fork](https://github.com/JackRobards/lit-analyzer) of [Rune Mehlsen’s lit-analyzer](https://github.com/runem/lit-analyzer). It is independently maintained and unaffiliated with the Lit team.

## Packages

A pnpm workspace with four ESM-only npm packages plus an IntelliJ plugin:

- [**`@litlupe/web-component-analyzer`**](./packages/web-component-analyzer) — maintained fork of `web-component-analyzer`.
- [**`@litlupe/analyzer`**](./packages/analyzer) — core analysis engine, compiler adapters (TypeScript 6 + optional TypeScript 7.1), and `litlupe` CLI.
- [**`@litlupe/ts-plugin`**](./packages/ts-plugin) — TypeScript 6 language service plugin (`tsserver`).
- [**`@litlupe/language-server`**](./packages/language-server) — standalone Language Server Protocol (LSP) executable (`litlupe-lsp`) for TypeScript and JavaScript projects.
- [**LitLupe for IntelliJ**](./intellij) — IntelliJ IDEA Ultimate and WebStorm bridge plugin.

## Editor setup

### IntelliJ IDEA Ultimate & WebStorm

Install [**LitLupe**](./intellij) in IntelliJ IDEA Ultimate or WebStorm 2026.1.4–2027.1 on macOS ARM64 (Apple Silicon), Linux ARM64 or Linux x64. Starting with plugin 1.1.0, the language server is included. Support for 2027.1 is provisional until a preview build is available for testing.

Open a trusted project containing `tsconfig.json` or `jsconfig.json` and a JS or TS file. LitLupe supplies template diagnostics, completions, hover, definitions, rename, and quick fixes, including missing imports. Keep the IDE's TypeScript service enabled for ordinary code, signature help, highlighting, and formatting. No `tsconfig.json` plugin entry or compiler change is required.

Use a configured local Node interpreter or Node.js 24 or 26 on `PATH`. Configure automatic startup, template injection, restart, and workspace-local overrides under **Languages & Frameworks → LitLupe**.

To pin the server version for a team, run `npm install -D --save-exact @litlupe/language-server` or the equivalent with pnpm or Yarn using `node_modules`. The nearest package declaring the server takes priority. If the declared version is missing or incompatible, LitLupe reports the installation problem. To return to the bundle, remove the dependency from the project.

The plugin follows Lit imports, including aliases, and suppresses IntelliJ's **Unknown attribute** warning for single-expression bindings such as `@change=${handler}`, `?disabled=${busy}` and `.value=${query}` in HTML injected into Lit `html` and `svg` templates. Ordinary HTML attribute checks stay enabled.

The analyzer checks handlers in templates named `html` and `raw` by default. For aliases, configure [`htmlTemplateTags`](./docs/rules.md#no-unknown-event). To catch misspelled event names, set [`no-unknown-event`](./docs/rules.md#no-unknown-event) to **warn** under **Rule severities** or in `.litluperc.json`.

For optional team onboarding, merge the following into a versioned `.idea/externalDependencies.xml` (LitLupe never edits this file):

```xml
<project version="4">
  <component name="ExternalDependencies">
    <plugin id="io.github.litlupe" />
  </component>
</project>
```

To investigate slow edits, use [performance tracing](./intellij/README.md#performance-tracing) under **Tools → LitLupe** in plugin 1.2.0 or later. Projects that pin the language server need version 1.1.0 or later for tracing.

### Other editors & LSP clients

- **Generic LSP clients** (including manual registration in IDEA 2026.3+, after disabling automatic startup in LitLupe settings): install `@litlupe/language-server` and register `node_modules/.bin/litlupe-lsp --stdio`. See [`@litlupe/language-server`](./packages/language-server/README.md) for file extensions, configuration section, and backend options.
- **TypeScript 6 `tsserver` editors** (such as VS Code): see [`@litlupe/ts-plugin`](./packages/ts-plugin/README.md). Use one Lit editor provider per session.

### Navigate and rename custom elements

On an opening or closing tag, use **Go to Definition** to find the component or **Rename** to update the tag across the project.

### Fix template diagnostics

Enable `strict` in [shared configuration](#shared-configuration) to get quick fixes for [missing imports](./docs/rules.md#no-missing-import) and [unknown bindings](./docs/jsdoc.md#quick-fixes-for-unknown-bindings). Enable [`no-unknown-event`](./docs/rules.md#no-unknown-event) separately to catch listener typos.

## Shared configuration

All three hosts (`@litlupe/analyzer` CLI, `@litlupe/ts-plugin`, and `@litlupe/language-server`) work without a configuration file. To share settings across them, create `.litluperc.json`:

```json
{
	"strict": true,
	"rules": {
		"no-unknown-event": "warn",
		"no-missing-import": "error"
	},
	"globalTags": ["app-shell"]
}
```

The nearest `.litluperc.json` overrides `tsconfig.json` plugin settings; explicit host or CLI options take priority. See [config.schema.json](./packages/analyzer/src/config.schema.json) (also exported as `@litlupe/analyzer/config.schema.json`) for all supported options.

`compilerBackend` is used only by `@litlupe/language-server`: the default `"automatic"` runs TypeScript 7.1 with automatic per-project fallback to TypeScript 6, while `"typescript6"` always uses TypeScript 6. See [`@litlupe/language-server`](./packages/language-server/README.md#compiler-backend) for details.

## Migrating from lit-analyzer

Both analyzers install their own TypeScript 6 compiler. You can keep your project's TypeScript version when using the CLI or language server. Only `@litlupe/ts-plugin` requires a TypeScript 6.x `tsserver` host. Replace the packages you use and update imports and lockfiles:

| Previous package                              | LitLupe package                   |
| --------------------------------------------- | --------------------------------- |
| `@jackolope/lit-analyzer` or `lit-analyzer`   | `@litlupe/analyzer`               |
| `@jackolope/ts-lit-plugin` or `ts-lit-plugin` | `@litlupe/ts-plugin`              |
| `web-component-analyzer` (analysis API only)  | `@litlupe/web-component-analyzer` |

- **CLI** — Replace `lit-analyzer` with `litlupe` in your scripts. It prefers the [optional TypeScript 7.1 backend](./packages/analyzer/README.md#optional-typescript-71-backend) when available; run with `--debug` to check the selected compiler.
- **TypeScript 6 plugin** — Change `compilerOptions.plugins[].name` in `tsconfig.json` to `@litlupe/ts-plugin`, preserve your rule settings, and restart the TypeScript server. See [plugin configuration](./packages/ts-plugin/README.md#configuration).
- **Programmatic API** — Switch to ESM imports from the public entry points (`LitLupe` and `DefaultLitLupeContext` from `@litlupe/analyzer`, and optionally `TypeScript71Compiler` from `@litlupe/analyzer/typescript71`). See [`@litlupe/analyzer`](./packages/analyzer/README.md#programmatic-api) for usage details.

## Rules & JSDoc

- [Rules reference](./docs/rules.md)
- [Documenting components with JSDoc](./docs/jsdoc.md)

## Development

### Install & build

Use the Node.js and pnpm versions declared in [package.json](./package.json):

```sh
pnpm install
pnpm build
```

All four npm packages emit to `lib/`. Run `pnpm watch` inside a package directory to rebuild continuously.

### Run & test

The offline release checks in `pnpm test:release` and `pnpm check` require Python 3.11+ and Git.

Run the CLI locally from `packages/analyzer` after `pnpm build`:

```sh
./cli.js path/to/a-file.ts
```

Run tests and checks from the repo root:

```sh
pnpm test         # build all packages and run all Vitest suites (TS 6, TS 7.1, tsserver smoke tests)
pnpm check        # pnpm test + pnpm lint + pnpm fallow:check + pnpm check:complexity
pnpm test:packed  # pack tarballs and test in temporary npm/pnpm consumers (requires network access)
pnpm test:watch   # watch mode (does not rebuild emitted lib/ across packages)
```

Filter `@litlupe/analyzer` to a single compiler backend when iterating:

```sh
COMPILER_BACKEND=typescript6 pnpm --filter @litlupe/analyzer test
COMPILER_BACKEND=typescript71 pnpm --filter @litlupe/analyzer test
```

- **IntelliJ plugin & IDE E2E tests** (`pnpm test:ide`): see [intellij/README.md](./intellij/README.md).
- **Language server benchmarks**: see [packages/language-server/README.md](./packages/language-server/README.md#benchmarks).

### Tooling

- `pnpm lint` checks formatting and treats Oxlint warnings as errors. Fix formatting with `pnpm format`.
- **Dead code**: `pnpm fallow:check` (run ad-hoc Fallow commands via `pnpm exec fallow <cmd>`).
- `pnpm check:complexity` flags new findings above 10 cyclomatic or 15 cognitive complexity. Fallow matches [existing findings](./fallow-health-baseline.json) by file and function name.
- **Import convention**: relative imports must end in `.js` (`import { foo } from './lib/foo.js'`).
- **Version constants**: `VERSION` exports are read from each package's `package.json` at runtime — never hand-edit them.

When you resolve a complexity finding, refresh the baseline and check that the diff removes only the expected findings. The save command can exit with status 1 while other findings remain.

```sh
pnpm exec fallow health --complexity --max-crap 0 --no-cache --baseline-mode identity --save-baseline fallow-health-baseline.json
pnpm exec oxfmt fallow-health-baseline.json
pnpm check:complexity
```

### Releasing

All four public npm packages ship together at one version. The largest requested SemVer bump applies to the highest current version in the group. Internal dependencies use `workspace:*` so each tarball requires the exact matching release. The [IntelliJ plugin](./intellij/README.md) has its own release cycle.

Record changes with `pnpm change` for the affected packages. Preview with `pnpm version -r --dry-run` and check that all four packages move to the same version. Apply with `pnpm version -r`. Summarize user-facing changes by component in the [LitLupe changelog](./CHANGELOG.md). Review and commit the manifests, generated package changelogs, ledger and any lockfile updates with that summary.

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each package using `klinaker/litlupe`, workflow `release_npm.yml` and the GitHub environment `npm` restricted to `main`. Leave both **Allow npm publish** and **Allow npm dist-tag** unchecked. Require 2FA and disallow tokens in publishing access.

Run the [coordinator](./scripts/release_npm.py) from the repo root with Python 3.11+, GitHub CLI and npm 11.15+. Keep its private state under `~/.local/state/litlupe/npm/<version>/`. Use a clean, up-to-date `main`.

1. Run `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm test:packed`. Set `out=$(mktemp -d)`, then run `node scripts/check-release.mjs > "$out/release-manifest.json"`, `pnpm -r pack --pack-destination "$out"` and `python3 scripts/release_npm.py inspect --out "$out"`. Review the commit, package contents, pins and SHA-512 values.
2. Save the approved original with `python3 scripts/release_npm.py init --out "$out"`. Check [verification access](#npm-verification-access) and the GitHub npm environment, then run `python3 scripts/release_npm.py dispatch` once. [Release NPM](./.github/workflows/release_npm.yml) repeats the checks and stages via OIDC with provenance.
3. Run `python3 scripts/release_npm.py status` to reconcile attempts, npm versions, pending IDs, tags and releases. After staging, `python3 scripts/release_npm.py resume` checks IDs, names, versions, `latest` tags and all downloaded bytes against the original. It waits for validation with bounded backoff.
4. Match the publisher and IDs to the Actions run. Give the owner the four verified rows. In npmjs.com account settings → Staged Packages, the owner can [batch approve](https://docs.npmjs.com/staged-publishing/) just those four versions with one 2FA challenge. If unavailable, the owner approves those IDs individually with 2FA. Each can succeed independently.
5. After owner confirmation, run `python3 scripts/release_npm.py resume --approved`. Check public hashes, SLSA metadata, fresh installs and generated changelog notes. Skip signature audits. When authorized, `python3 scripts/release_npm.py publish` repeats verification, publishes the annotated tag and GitHub release and checks the manifest asset byte for byte.

If interrupted, use `status` and `resume`. Verify only the remaining batch after checking the public subset. Never dispatch again to resolve delays. See [recovery and owner handoff](./.agents/skills/litlupe-release/references/publish.md#interrupted-uploads).

### npm verification access

On macOS, the owner can [create a granular npm token](https://docs.npmjs.com/creating-and-viewing-access-tokens/) for `klinaker` with a longer expiration and **Read-only** access to exactly `@litlupe/web-component-analyzer`, `@litlupe/analyzer`, `@litlupe/ts-plugin` and `@litlupe/language-server`. Select individual packages, leave organization access at **No access** and 2FA bypass off. Review the permissions before generating and record the expiration.

For setup or rotation, run this yourself in a private local terminal. Keep `-w` last and enter the token only at the hidden Keychain prompt. Never put it in a command, chat, shell profile, npm config or CI.

```sh
/usr/bin/security add-generic-password -U -a klinaker -s litlupe.npm.verify -w
```

From the reviewed checkout run `node scripts/verify-staged.mjs --preflight`. It checks the account and lists stages, blocking on any pending LitLupe version. On rotation, confirm the new credential works and revoke the previous token on npm. For removal, revoke it on npm and delete the `litlupe.npm.verify` item in Keychain Access.

The verifier uses the npm CLI beside Node with a temporary home, cache and registry-specific credential placeholder. Only its npm read processes receive the token. If Keychain is unavailable or the token expired, rotate it or use an existing authenticated `klinaker` npm session explicitly. Put `--npm-login` first on each verifier invocation, e.g. `node scripts/verify-staged.mjs --npm-login --preflight`. This skips Keychain and reads normal npm configuration. The owner handles any sign-in separately. GitHub Actions still stages via OIDC.

## License

Licensed under [MIT](./LICENSE.md).
