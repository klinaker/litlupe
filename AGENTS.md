# Agent guidance

- Use scoped Conventional Commits for all commit messages.
- Consumer and plugin smoke tests load emitted `lib/` workspace packages. Rebuild affected packages before running individual package tests; `test:watch` alone does not rebuild them. `pnpm test` builds all packages and runs all Vitest suites (TS 6, TS 7.1, and `tsserver` smoke tests); `pnpm check` also runs lint, format, and Fallow dead-code checks.
- While iterating, run only the affected test files on one compiler, e.g. `COMPILER_BACKEND=typescript6 pnpm --filter @litlupe/analyzer test src/test/rules/no-unknown-slot.ts`, then repeat with `typescript71`. Without `COMPILER_BACKEND` each analyzer test runs on both.
- Run `pnpm check` on the final revision. Repeat it only after further changes to code, tests, dependencies or tooling, and avoid overlapping it with another full suite or IDE run in the same task.
- Never run `pnpm test:ide` unless the user explicitly asks you to run the IDE end-to-end tests.
- Use [`$litlupe-release`](.agents/skills/litlupe-release/SKILL.md) for stable npm and GitHub releases.
- Use [`$litlupe-intellij-release`](.agents/skills/litlupe-intellij-release/SKILL.md) for IntelliJ plugin releases.
- For a combined release, run `$litlupe-release` first, then `$litlupe-intellij-release` with the verified commit and server version.
