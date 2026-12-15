# @litlupe/ts-plugin

## 1.0.2

- Install matching versions of both analyzer packages so upgrading the plugin also updates its template checks.

## 1.0.0

- Register `@litlupe/ts-plugin` in `tsconfig.json` for Lit template diagnostics, completions, hover information and quick fixes in TypeScript 6 editors that use `tsserver`.
- Navigate to component declarations and rename custom element tags across files alongside TypeScript references.
- Share analyzer rules through `.litluperc.json`. Its settings take precedence over the plugin entry in `tsconfig.json`.
