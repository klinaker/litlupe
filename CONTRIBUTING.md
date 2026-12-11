# Contributing

See [README.md#development](./README.md#development) for setup, build, test, and release instructions.

## Workflow

1. Fork and clone `https://github.com/klinaker/litlupe.git`.
2. Install dependencies: `pnpm install --frozen-lockfile`.
3. Make your changes and add/update Vitest tests.
4. Run the full verification gate: `pnpm check`.
5. If your change should be released, record a change intent with `pnpm change`.
6. Open a pull request against `main`.
