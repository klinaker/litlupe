# @litlupe/language-server

Standalone Language Server Protocol (LSP) executable (`litlupe-lsp`) providing type checking and language intelligence for Lit templates and Web Components.

Requires Node.js `^24 || ^26` on Linux or macOS (Apple Silicon). Supports TypeScript 6, TypeScript 7, and JavaScript projects (`tsconfig.json` or `jsconfig.json`).

## Installation

The [IntelliJ plugin](https://github.com/klinaker/litlupe#editor-setup) includes the server starting with plugin 1.1.0 on macOS ARM64 (Apple Silicon), Linux ARM64 and Linux x64. Install the npm package for other LSP clients or to override the bundled server.

```sh
npm install -D @litlupe/language-server
```

npm, pnpm, and Yarn with `node_modules` are supported.

## Editor & LSP client setup

- **IntelliJ IDEA Ultimate & WebStorm**: install the LitLupe plugin and open a trusted project. See the [editor setup guide](https://github.com/klinaker/litlupe#editor-setup).
- **Generic LSP clients**: register the project-local executable with working directory set to the declaring package:
  - **Command**: `node_modules/.bin/litlupe-lsp --stdio`
  - **File extensions**: `ts`, `tsx`, `mts`, `cts`, `js`, `jsx`, `mjs`, `cjs`
  - **Configuration section**: `litlupe` (sent via initialization options or `workspace/didChangeConfiguration` under `settings["litlupe"]`; send `{}` to clear local overrides)

## Configuration

Share analyzer settings across `@litlupe/language-server`, `@litlupe/analyzer`, and `@litlupe/ts-plugin` with [`.litluperc.json`](https://github.com/klinaker/litlupe#shared-configuration). See [config.schema.json](https://github.com/klinaker/litlupe/blob/main/packages/analyzer/src/config.schema.json) for all supported options.

### Compiler backend

The `compilerBackend` option is specific to `@litlupe/language-server` and never requires changing your project's TypeScript dependency:

- `"automatic"` (default) — runs the server's bundled TypeScript 7.1 compiler even in TypeScript 6 projects. Startup failure, unsupported compiler options, or a repeated native compiler crash triggers per-project fallback to TypeScript 6.
- `"typescript6"` — uses a compatible pre-7 project TypeScript compiler if present, or the server's bundled TypeScript 6 otherwise.

## Performance tracing

Set `LITLUPE_TRACE` to a fresh output directory in the server environment to record newline-delimited JSON (`.ndjson`) from the server and its workers. Set `LITLUPE_TRACE_HASH_PATHS=1` to hash file paths. Review traces before sharing them.

LSP clients can send `litlupe/tracing` notifications with `{"action":"start"}` and `{"action":"stop"}` to record a specific interaction. The stop response arrives as a `litlupe/tracingStatus` notification with the merged Perfetto trace path in `traceFile`. For intermittent slowdowns, send `{"action":"rolling","enabled":true}` and then `{"action":"dump"}` to save up to the last 60 seconds. Send `{"action":"rolling","enabled":false}` to disable the buffer.

## Benchmarks

In the monorepo, after running `pnpm build`, run from `packages/language-server` (set `LITLUPE_SERVER_SCRIPT` to compare against another build's CLI):

```sh
pnpm benchmark:generate /tmp/litlupe-bench
pnpm benchmark --backend automatic /tmp/litlupe-bench /tmp/litlupe-bench/app.ts
pnpm benchmark --backend typescript6 /tmp/litlupe-bench /tmp/litlupe-bench/app.ts
pnpm benchmark:profile /tmp/litlupe-bench /tmp/litlupe-bench/app.ts /tmp/litlupe-bench.cpuprofile
```

## Attribution & License

Builds on [JackRobards’ fork](https://github.com/JackRobards/lit-analyzer) of [Rune Mehlsen’s lit-analyzer](https://github.com/runem/lit-analyzer), `web-component-analyzer`, and the archived `lit-intellij` server. Independently maintained and unaffiliated with the Lit team.

Licensed under [MIT](https://opensource.org/licenses/MIT).
