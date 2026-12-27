# @litlupe/analyzer

CLI and programmatic analyzer that type checks bindings in lit-html templates.

Requires Node.js `^24 || ^26` on Linux or macOS (Apple Silicon). The analyzer installs its own TypeScript 6 compiler for the default API and CLI fallback. Your project can keep its own TypeScript version.

## Installation

```sh
npm install -D @litlupe/analyzer
```

For editor integration, use [`@litlupe/language-server`](https://github.com/klinaker/litlupe/tree/main/packages/language-server) (IntelliJ and LSP clients, TypeScript 6 and 7) or [`@litlupe/ts-plugin`](https://github.com/klinaker/litlupe/tree/main/packages/ts-plugin) (TypeScript 6 `tsserver` editors).

## CLI usage

`litlupe` analyzes the given file, directory, or glob patterns and prints diagnostics to stdout. When omitted, it defaults to `src/**/*.{js,jsx,ts,tsx}`.

```sh
npx litlupe src
npx litlupe "src/**/*.{js,ts}"
npx litlupe my-element.js
npx litlupe --format markdown --outFile result.md
npx litlupe --strict --rules.no-unknown-tag-name off
```

### Performance tracing

Set `LITLUPE_TRACE` to a fresh directory to record analysis timings in newline-delimited JSON (`.ndjson`). For example, run `LITLUPE_TRACE="$PWD/traces" npx litlupe src`. Set `LITLUPE_TRACE_HASH_PATHS=1` to hash file paths and review the trace before sharing it.

### Configuration

Share rule settings across the CLI, TS6 plugin, and language server with [`.litluperc.json`](https://github.com/klinaker/litlupe#shared-configuration) (see [config.schema.json](https://github.com/klinaker/litlupe/blob/main/packages/analyzer/src/config.schema.json)). Legacy `tsconfig.json` `compilerOptions.plugins` settings are still read as a fallback; `.litluperc.json` overrides `tsconfig.json`, and CLI flags take highest priority.

Run `npx litlupe --help` for the full list of options and rules. Key CLI flags:

| Option                       | Description                                                          | Default |
| :--------------------------- | :------------------------------------------------------------------- | :------ |
| `--help`                     | Print help message and available rule IDs                            |         |
| `--rules.<rule-name>`        | Set rule severity (`off`, `warn`, `error`)                           |         |
| `--strict`                   | Enable strict default ruleset                                        | `false` |
| `--format`                   | Output format: `code`, `list`, or `markdown`                         | `code`  |
| `--noColor`                  | Disable colored output                                               | `false` |
| `--outFile`                  | Write report to a single file                                        |         |
| `--maxWarnings`              | Fail if warning count exceeds this number (`-1` disables)            | `-1`    |
| `--quiet`                    | Report only errors, omitting warnings                                | `false` |
| `--failFast`                 | Stop after the first failing diagnostic                              | `false` |
| `--maxProjectImportDepth`    | Max dependency depth in project files (`-1` for unlimited)           | `-1`    |
| `--maxNodeModuleImportDepth` | Max dependency depth in `node_modules` (`-1` for unlimited)          | `1`     |
| `--debug`                    | Print selected compiler backend, matched files, and per-file timings | `false` |

## Optional TypeScript 7.1 backend

Install the optional compiler under the `typescript-7.1` alias (matching `peerDependencies["typescript-7.1"]` in `package.json`):

```sh
npm install -D @litlupe/analyzer typescript-7.1@npm:typescript@7.1.2
```

The CLI uses `typescript-7.1` automatically when present and falls back to TypeScript 6 if it is unavailable or rejects the project configuration. Run with `--debug` to see which compiler was selected. CLI globs select input files even when a parent `tsconfig.json` excludes them.

## Programmatic API

The package is ESM-only. Pass file names to `LitLupe` methods (such as `getDiagnosticsInFile`) and keep compiler nodes and types within the operation that produced them.

**TypeScript 6 (default):**

This example assumes a TypeScript 6 host. Pass the same compiler instance that created `program` as `ts`.

```ts
import { DefaultLitLupeContext, LitLupe } from '@litlupe/analyzer';
import ts from 'typescript';

const context = new DefaultLitLupeContext({ ts, getProgram: () => program });
const analyzer = new LitLupe(context);
const diagnostics = analyzer.getDiagnosticsInFile(fileName);
```

**Optional TypeScript 7.1 adapter:**

```ts
import { DefaultLitLupeContext, LitLupe } from '@litlupe/analyzer';
import { TypeScript71Compiler } from '@litlupe/analyzer/typescript71';

const compiler = new TypeScript71Compiler(api, () => snapshot, configFileName);
const analyzer = new LitLupe(new DefaultLitLupeContext({ compiler }));
```

The host supplies the synchronous API, current snapshot, and project config path, and owns their lifetime. Include `ESNext.Disposable` in your TypeScript `lib` if your target lacks disposable symbols. Only `@litlupe/analyzer/typescript71` references the optional compiler declarations.

**Shared configuration helpers:** import `makeConfig`, `readConfig`, and `mergeConfig` from `@litlupe/analyzer/config`, or import the JSON Schema from `@litlupe/analyzer/config.schema.json`.

## Documentation

- [Rules reference](https://github.com/klinaker/litlupe/blob/main/docs/rules.md)
- [Documenting components with JSDoc](https://github.com/klinaker/litlupe/blob/main/docs/jsdoc.md)

## License

Licensed under [MIT](https://opensource.org/licenses/MIT).
