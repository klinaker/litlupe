# Contributing

See [README.md#development](./README.md#development) for setup, build, test, and release instructions.

## Workflow

1. Fork and clone `https://github.com/klinaker/litlupe.git`.
2. Install dependencies: `pnpm install --frozen-lockfile`.
3. Make your changes and add/update Vitest tests.
4. Run the full verification gate: `pnpm check`.
5. If your change should be released, record a change intent with `pnpm change`.
6. Open a pull request against `main`.

CI runs on Ubuntu for pull requests and pushes to `main`. To check the build and packed npm consumers on macOS with Node.js 24, open **Actions → macOS CI → Run workflow** on GitHub and select the branch to test.
