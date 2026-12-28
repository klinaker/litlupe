---
name: litlupe-release
description: Prepare, dry-run, stage, resume or verify stable LitLupe npm and GitHub releases.
---

# Release LitLupe on npm

A full release covers the release PR, merge after CI passes, staging, public verification, annotated tag and GitHub release. Honor narrower requests and existing authorization. Ask before rejecting stages or repeating an upload.

For combined releases, include the independent IntelliJ plugin version and change notes in the release PR before staging. After the npm and GitHub release, pass the approved commit and verified public server version to [`$litlupe-intellij-release`](../litlupe-intellij-release/SKILL.md).

Use CLI tools and APIs from the repo root. Use Python 3.11+ and `gh`. Keep dry runs in `$out` from `mktemp -d`. The [coordinator](../../../scripts/release_npm.py) saves reviewed release state in `~/.local/state/litlupe/npm/<version>/`. Use the [read-only verifier](references/preflight.md#npm-access) for private npm reads. Only the owner handles token setup, sign-in and approval. Never open a browser, ask for secrets or store tokens, 2FA codes or approval links.

## Release steps

1. [Prepare](references/preflight.md) all four packages at one stable version with exact internal pins and one manifest. For versions through 1.0.1 use the tagged plan and tooling. For dry runs, report checks, blockers and next steps, then stop.
2. [Stage once](references/publish.md) via GitHub Actions. Verify all four downloads against the original manifest. [Ask the owner once](references/publish.md#review-and-approval) to batch approve exactly those four on npmjs.com with one 2FA challenge when available. Never approve for them.
3. After owner confirmation, [verify publication](#public-verification). Stop on discrepancies or failed tests.
4. [Tag and publish on GitHub](references/publish.md#github-release) using the approved SHA even if `main` advanced.

**Resuming** — From a clean checkout of the approved SHA, run `python3 scripts/release_npm.py status` then follow [recovery](references/publish.md#interrupted-uploads). Recover the original manifest from the conversation or a verified release asset if necessary. Stop if missing. Never derive it from published hashes.

## Public verification

From the same checkout with frozen dependencies installed, after the owner confirms every approval, run the following command.

```sh
python3 scripts/release_npm.py resume --approved
```

This checks for outstanding stages, reconciles each attempt and invokes [public verification](scripts/verify-public.mjs). It polls metadata, `latest`, downloads and SLSA for up to 15 minutes. Require matching SHA-512, package subject, repository, workflow, ref, run, attempt and commit, then [fresh consumer tests](scripts/smoke.mjs) of exact versions and the unpinned server. Test additional release-note quick starts in a fresh project. Skip signature audits, including `npm audit signatures`. Review the generated notes before publishing.

For an already public release missing its summary, reconcile Actions logs, run SHA and registry first. For verification only, use the absolute path to the current `verify-public.mjs` from the approved checkout with `PLAN.json --actions RUN/ATTEMPT`. Never use this fallback for staging review.
