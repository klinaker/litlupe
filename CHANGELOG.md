# LitLupe changelog

## 1.0.4 — 2026-12-18

- **Analyzer** — A new quick fix can add a getter, setter and private field for an unknown property binding on a plain `HTMLElement`. Native `slot` bindings now accept `null` and `undefined` when the parent accepts the default slot or declares no slots.
- **CLI** — Checks of individual files now include declaration files from the nearest TypeScript project, so checking only changed files preserves project types.
- **Analyzer and language server** — The native compiler is now stable TypeScript 7.1.2. The IntelliJ bundle selects the compiler for the IDE architecture even when Node runs under Rosetta. LitLupe falls back to TypeScript 6 if the compiler is missing or cannot be executed.

## 1.0.3 — 2026-12-17

All four npm packages now ship together at the same version. Upgrade the package you use directly to get matching LitLupe dependencies, including the missing-import fix from 1.0.1.

- **Analyzer and CLI** — Missing-import quick fixes prefer public package exports and project aliases. LitLupe offers an edit only when TypeScript resolves the import to the file that registers the element. The `no-unclosed-tag` diagnostic now names the tag that implicitly closed the element. Completions and checks recognize five more ARIA attributes.
- **Analyzer and Web Component Analyzer** — Both install their own TypeScript 6 compiler. The CLI fallback and standalone component analysis now work in TypeScript 7 projects without TypeScript peer warnings.
- **Language server and TypeScript plugin** — Tag renames check the current source and stop if any target cannot be verified. The server sends versioned edits to clients that support them. The plugin now loads through native ESM and still works with TypeScript 6 `tsserver`.

The IntelliJ plugin continues to use its own version.

## 1.0.2 — Skipped

The changes prepared for 1.0.2 are included in 1.0.3.

## 1.0.1 — 2026-12-15

The [analyzer](packages/analyzer/CHANGELOG.md) now puts missing imports on their own lines and preserves shebangs, directives such as `"use client"` and existing line endings.

The language server and TypeScript plugin remain at 1.0.0. If your lockfile pins `@litlupe/analyzer` to 1.0.0, update it to 1.0.1 to get the fix.

## 1.0.0 — 2026-12-15

The first LitLupe release brings Lit template checks to the command line and to JavaScript and TypeScript editors. It requires Node.js 24 or 26 on Linux or macOS.

- Check template bindings with the [analyzer](packages/analyzer/CHANGELOG.md) and its `litlupe` CLI. Share rules with your editor through [`.litluperc.json`](README.md#shared-configuration).
- Navigate from a custom element tag to its declaration, rename tags across a project and apply binding quick fixes with the [language server](packages/language-server/CHANGELOG.md) or the [TypeScript 6 plugin](packages/ts-plugin/CHANGELOG.md).
- Extract component metadata with the [Web Component Analyzer](packages/web-component-analyzer/CHANGELOG.md).

Moving from `lit-analyzer`? The [migration guide](README.md#migrating-from-lit-analyzer) lists the new package names, CLI command and TypeScript plugin configuration.
