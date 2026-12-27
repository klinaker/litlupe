# @litlupe/ts-plugin

## 1.1.0

### Patch Changes

- Refresh inherited LitLupe settings when the TypeScript project changes. Stop applying project-specific checks when the project removes the plugin.

- Updated dependencies:
  - @litlupe/analyzer@1.1.0

## 1.0.4

### Patch Changes

- Updated dependencies:
  - @litlupe/analyzer@1.0.4

## 1.0.3

- Load the plugin through native ESM while keeping the callable CommonJS entry point for TypeScript 6 `tsserver`.
- Install `@litlupe/analyzer` 1.0.3 for safer tag renames, improved import fixes, ARIA completions and unclosed-tag diagnostics.

## 1.0.2 — Skipped

The changes prepared for 1.0.2 are included in 1.0.3.

## 1.0.0

- Register `@litlupe/ts-plugin` in `tsconfig.json` for Lit template diagnostics, completions, hover information and quick fixes in TypeScript 6 editors that use `tsserver`.
- Navigate to component declarations and rename custom element tags across files alongside TypeScript references.
- Share analyzer rules through `.litluperc.json`. Its settings take precedence over the plugin entry in `tsconfig.json`.
