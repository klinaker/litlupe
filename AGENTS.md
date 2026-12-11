# Agent guidance

- `packages/web-component-analyzer` is the maintained vendored source. Change it here rather than restoring upstream package patches or bundled dependencies.
- Packages are ESM-only (`"type": "module"`). Use `.js` extensions for relative imports and default runtime imports of `typescript`.
- `packages/ts-plugin/index.cjs` (and `index.d.cts`) is the handwritten, tracked CJS bridge used by the TypeScript server. Preserve it; `lib/` build outputs are generated.
- Support TypeScript 6.x across all packages, plus the optional TypeScript 7.1 backend (`typescript-7.1` optional peer dependency on `@litlupe/analyzer`, lazily loaded only when `TypeScript71Compiler` runs). Keep internal dependencies on `workspace:` and external package dependencies on exact workspace catalog entries; preserve intentional peer and engine ranges.
- Consumer tests load emitted `lib/` workspace packages, and plugin smoke tests load `lib/` through the CJS bridge. Rebuild affected packages before running individual package tests; `test:watch` alone does not rebuild them. `pnpm test` builds all packages and runs all Vitest suites (TS 6, TS 7.1, and `tsserver` smoke tests); `pnpm check` also runs lint, format, and Fallow dead-code checks.
- For setup or debugging, use [Development](README.md#development). Toolchain versions and lint rules are defined by the manifests and configuration files.
- For releases, follow [Releasing](README.md#releasing). Use pnpm-native versioning (`pnpm change`, `pnpm version -r`, `pnpm publish -r`) targeting public npmjs.org. Version constants derive from package manifests; do not maintain them separately.
