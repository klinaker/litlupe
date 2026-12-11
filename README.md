# LitLupe

Type checking and language intelligence for Lit templates and Web Components. Requires Node.js 24 or 26 on Linux or macOS.

LitLupe builds on [JackRobards’ fork](https://github.com/JackRobards/lit-analyzer) of [Rune Mehlsen’s lit-analyzer](https://github.com/runem/lit-analyzer). It is independently maintained and unaffiliated with the Lit team.

## Packages

A pnpm workspace with three ESM-only npm packages:

- [**`@litlupe/web-component-analyzer`**](./packages/web-component-analyzer) — maintained fork of `web-component-analyzer`.
- [**`@litlupe/analyzer`**](./packages/analyzer) — core analysis engine, compiler adapters (TypeScript 6 + optional TypeScript 7.1), and `litlupe` CLI.
- [**`@litlupe/ts-plugin`**](./packages/ts-plugin) — TypeScript 6 language service plugin (`tsserver`).

## Migrating from lit-analyzer

Use TypeScript 6.x for `@litlupe/analyzer` and `@litlupe/ts-plugin`. Replace the packages you use and update imports and lockfiles:

| Previous package                              | LitLupe package                   |
| --------------------------------------------- | --------------------------------- |
| `@jackolope/lit-analyzer` or `lit-analyzer`   | `@litlupe/analyzer`               |
| `@jackolope/ts-lit-plugin` or `ts-lit-plugin` | `@litlupe/ts-plugin`              |
| `web-component-analyzer` (analysis API only)  | `@litlupe/web-component-analyzer` |

- **CLI** — Replace `lit-analyzer` with `litlupe` in your scripts.
- **TypeScript 6 plugin** — Change `compilerOptions.plugins[].name` in `tsconfig.json` to `@litlupe/ts-plugin`, preserve your rule settings, and restart the TypeScript server. See [plugin configuration](./packages/ts-plugin/README.md#configuration).
- **Programmatic API** — Switch to ESM imports from the public entry points (`LitLupe` and `DefaultLitLupeContext` from `@litlupe/analyzer`, and optionally `TypeScript71Compiler` from `@litlupe/analyzer/typescript71`). See [`@litlupe/analyzer`](./packages/analyzer/README.md#programmatic-api) for usage details.

## Rules & JSDoc

- [Rules reference](./docs/rules.md)
- [Documenting components with JSDoc](./docs/jsdoc.md)

## Development

### Install & build

Use the Node.js and pnpm versions declared in [package.json](./package.json):

```sh
pnpm install --frozen-lockfile
pnpm build
```

All three npm packages emit to `lib/`. Run `pnpm watch` inside a package directory to rebuild continuously.

### Run & test

Run the CLI locally from `packages/analyzer` after `pnpm build`:

```sh
./cli.js path/to/a-file.ts
```

Run tests and checks from the repo root:

```sh
pnpm test         # build all packages and run all Vitest suites (TS 6, TS 7.1, tsserver smoke tests)
pnpm check        # pnpm test + pnpm lint + pnpm fallow:check
pnpm test:packed  # pack tarballs and test in temporary npm/pnpm consumers (requires network access)
pnpm test:watch   # watch mode (does not rebuild emitted lib/ across packages)
```

Filter `@litlupe/analyzer` to a single compiler backend when iterating:

```sh
COMPILER_BACKEND=typescript6 pnpm --filter @litlupe/analyzer test
COMPILER_BACKEND=typescript71 pnpm --filter @litlupe/analyzer test
```

### Tooling

- **Lint & format**: `pnpm lint` (`oxlint` + `oxfmt --check`); fix formatting with `pnpm format`.
- **Dead code**: `pnpm fallow:check` (run ad-hoc Fallow commands via `pnpm exec fallow <cmd>`).
- **Import convention**: relative imports must end in `.js` (`import { foo } from './lib/foo.js'`).
- **Version constants**: `VERSION` exports are read from each package's `package.json` at runtime — never hand-edit them.

### Releasing

Record changes with `pnpm change`, preview with `pnpm version -r --dry-run`, apply with `pnpm version -r`, and commit the updated versions and changelogs to `main`.

Publish from GitHub Actions by running the **Release NPM** workflow ([`.github/workflows/release_npm.yml`](./.github/workflows/release_npm.yml)), which runs `pnpm check`, `pnpm test:packed`, `node scripts/check-release.mjs`, and `pnpm publish -r --provenance --tag latest` via npm trusted publishing.

For a manual local publish (such as publishing a brand-new package for the first time before configuring trusted publishing), check `pnpm config get @litlupe:registry` for conflicting scope settings and run from a clean checkout:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:packed
node scripts/check-release.mjs && pnpm publish -r --tag latest
```

## License

Licensed under [MIT](./LICENSE.md).
