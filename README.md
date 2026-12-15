# LitLupe

Type checking and language intelligence for Lit templates and Web Components. Requires Node.js 24 or 26 on Linux or macOS.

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

Install [**LitLupe**](./intellij) once in IntelliJ IDEA Ultimate or WebStorm 2026.1.4–2026.3, then add the language server to each project:

```sh
npm install -D @litlupe/language-server
```

Open a trusted project containing `tsconfig.json` or `jsconfig.json` and a JS or TS file. LitLupe supplies template diagnostics, completions, hover, definitions, rename, and quick fixes, including missing imports. Keep the IDE's TypeScript service enabled for ordinary code, signature help, highlighting, and formatting. No `tsconfig.json` plugin entry or compiler change is required.

npm, pnpm, and Yarn with `node_modules` are supported. Use a configured local Node interpreter or a compatible Node on `PATH`. Configure automatic startup, template injection, restart, and workspace-local overrides under **Languages & Frameworks → LitLupe**.

The plugin follows Lit imports, including aliases, and suppresses IntelliJ's **Unknown attribute** warning for single-expression listeners such as `@change=${handler}` in HTML injected into Lit `html` and `svg` templates. Ordinary HTML attribute checks stay enabled.

The analyzer checks handlers in templates named `html` and `raw` by default. For aliases, configure [`htmlTemplateTags`](./docs/rules.md#no-unknown-event). To catch misspelled event names, set [`no-unknown-event`](./docs/rules.md#no-unknown-event) to **warn** under **Rule severities** or in `.litluperc.json`.

For optional team onboarding, merge the following into a versioned `.idea/externalDependencies.xml` (LitLupe never edits this file):

```xml
<project version="4">
  <component name="ExternalDependencies">
    <plugin id="io.github.litlupe" />
  </component>
</project>
```

### Other editors & LSP clients

- **Generic LSP clients** (including manual registration in IDEA 2026.3+, after disabling automatic startup in LitLupe settings): install `@litlupe/language-server` and register `node_modules/.bin/litlupe-lsp --stdio`. See [`@litlupe/language-server`](./packages/language-server/README.md) for file extensions, configuration section, and backend options.
- **TypeScript 6 `tsserver` editors** (such as VS Code): see [`@litlupe/ts-plugin`](./packages/ts-plugin/README.md). Use one Lit editor provider per session.

### Navigate and rename custom elements

Place the caret on `my-card` in either tag of `<my-card></my-card>` in a Lit template. Use **Go to Declaration** or **Go to Definition** to open the component declaration. To change the tag name, invoke **Rename** and enter an unused custom element name such as `profile-card`. In IntelliJ IDEA and WebStorm, choose **Rename Lit element across project** if prompted.

LitLupe looks for opening and closing tags, component registrations and `HTMLElementTagNameMap` keys in the active TypeScript or JavaScript project. It skips dependencies. Review the edits if your project builds tag names dynamically or uses the same component in several projects.

### Fix template diagnostics

Open your editor's quick fixes (**Context Actions** in IntelliJ IDEA and WebStorm) on the highlighted name. Enable `strict` in [shared configuration](#shared-configuration) to check missing imports and unknown attributes and properties.

- **Missing import** — [Import the module](./docs/rules.md#no-missing-import) that registers the element.
- **Unknown binding** — Correct a typo or [declare the binding on the component](./docs/jsdoc.md#quick-fixes-for-unknown-bindings). A JSDoc fix documents an existing API. A Lit decorator fix adds a reactive property.
- **Unknown event** — Enable [`no-unknown-event`](./docs/rules.md#no-unknown-event) separately, even in strict mode. Check the suggested event name or document the event on the component that emits it.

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

Use TypeScript 6.x for `@litlupe/analyzer` (with optional TypeScript 7.1 for the CLI) and `@litlupe/ts-plugin`; `@litlupe/language-server` supports both TypeScript 6 and TypeScript 7 projects. Replace the packages you use and update imports and lockfiles:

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

Record changes with `pnpm change`, preview with `pnpm version -r --dry-run`, apply with `pnpm version -r`, and commit the updated versions and changelogs to `main`.

Publish from GitHub Actions by running the **Release NPM** workflow ([`.github/workflows/release_npm.yml`](./.github/workflows/release_npm.yml)), which runs `pnpm check`, `pnpm test:packed`, `node scripts/check-release.mjs`, and `pnpm publish -r --provenance --tag latest` via npm trusted publishing.

For a manual local publish (such as publishing a brand-new package for the first time before configuring trusted publishing), check `pnpm config get @litlupe:registry` for conflicting scope settings and run from a clean checkout:

```sh
pnpm install
pnpm check
pnpm test:packed
node scripts/check-release.mjs && pnpm publish -r --tag latest
```

## License

Licensed under [MIT](./LICENSE.md).
