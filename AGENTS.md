# Agent guidance

- Use scoped Conventional Commits for all commit messages.
- Consumer tests load emitted `lib/` workspace packages, and plugin smoke tests load `lib/` through the CJS bridge. Rebuild affected packages before running individual package tests; `test:watch` alone does not rebuild them. `pnpm test` builds all packages and runs all Vitest suites (TS 6, TS 7.1, and `tsserver` smoke tests); `pnpm check` also runs lint, format, and Fallow dead-code checks.
- Never run `pnpm test:ide` unless the user explicitly asks you to run the IDE end-to-end tests.
- Use the [`$litlupe-release`](.agents/skills/litlupe-release/SKILL.md) skill when preparing, publishing, or verifying stable LitLupe npm releases and their GitHub releases.
