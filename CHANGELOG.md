# LitLupe changelog

## 1.0.0 — 2026-12-15

The first LitLupe release brings Lit template checks to the command line and to JavaScript and TypeScript editors. It requires Node.js 24 or 26 on Linux or macOS.

- Check template bindings with the [analyzer](packages/analyzer/CHANGELOG.md) and its `litlupe` CLI. Share rules with your editor through [`.litluperc.json`](README.md#shared-configuration).
- Navigate from a custom element tag to its declaration, rename tags across a project and apply binding quick fixes with the [language server](packages/language-server/CHANGELOG.md) or the [TypeScript 6 plugin](packages/ts-plugin/CHANGELOG.md).
- Extract component metadata with the [Web Component Analyzer](packages/web-component-analyzer/CHANGELOG.md).

Moving from `lit-analyzer`? The [migration guide](README.md#migrating-from-lit-analyzer) lists the new package names, CLI command and TypeScript plugin configuration.
