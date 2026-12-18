# Agent guidance

- Use scoped Conventional Commits for all commit messages.
- Consumer and plugin smoke tests load emitted `lib/` workspace packages. Rebuild affected packages before running individual package tests; `test:watch` alone does not rebuild them. `pnpm test` builds all packages and runs all Vitest suites (TS 6, TS 7.1, and `tsserver` smoke tests); `pnpm check` also runs lint, format, and Fallow dead-code checks.
- Never run `pnpm test:ide` unless the user explicitly asks you to run the IDE end-to-end tests.
- Use [`$litlupe-release`](.agents/skills/litlupe-release/SKILL.md) for stable npm and GitHub releases.
- Use [`$litlupe-intellij-release`](.agents/skills/litlupe-intellij-release/SKILL.md) for IntelliJ plugin releases.
- For a combined release, run `$litlupe-release` first, then `$litlupe-intellij-release` with the verified commit and server version.
