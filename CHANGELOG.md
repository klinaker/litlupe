# LitLupe changelog

## 1.0.2 — Unreleased

All four npm packages now ship at the same version. Upgrade the package you use directly to get its matching LitLupe dependencies.

- **Language server and TypeScript plugin** — Both install the matching analyzer, including the missing-import fix from 1.0.1. You no longer need to update the transitive analyzer separately.
- **Analyzer and Web Component Analyzer** — The analyzer pins the matching Web Component Analyzer. The component discovery API is unchanged.

The IntelliJ plugin continues to use its own version.

## 1.0.1 — 2026-12-15

The [analyzer](packages/analyzer/CHANGELOG.md) now puts missing imports on their own lines and preserves shebangs, directives such as `"use client"` and existing line endings.

The language server and TypeScript plugin remain at 1.0.0. If your lockfile pins `@litlupe/analyzer` to 1.0.0, update it to 1.0.1 to get the fix.

## 1.0.0 — 2026-12-15

The first LitLupe release brings Lit template checks to the command line and to JavaScript and TypeScript editors. It requires Node.js 24 or 26 on Linux or macOS.

- Check template bindings with the [analyzer](packages/analyzer/CHANGELOG.md) and its `litlupe` CLI. Share rules with your editor through [`.litluperc.json`](README.md#shared-configuration).
- Navigate from a custom element tag to its declaration, rename tags across a project and apply binding quick fixes with the [language server](packages/language-server/CHANGELOG.md) or the [TypeScript 6 plugin](packages/ts-plugin/CHANGELOG.md).
- Extract component metadata with the [Web Component Analyzer](packages/web-component-analyzer/CHANGELOG.md).

Moving from `lit-analyzer`? The [migration guide](README.md#migrating-from-lit-analyzer) lists the new package names, CLI command and TypeScript plugin configuration.
