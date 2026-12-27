---
name: litlupe-release
description: Prepare, dry-run, stage, resume or verify stable LitLupe npm and GitHub releases.
---

# Release LitLupe on npm

A full release covers the release PR, merge after CI passes, staging, public verification, annotated tag and GitHub release. Honor narrower requests and existing authorization. Ask before rejecting stages or repeating an upload.

For combined releases, include the independent IntelliJ plugin version and change notes in the release PR before staging. After the npm and GitHub release, pass the approved commit and verified public server version to [`$litlupe-intellij-release`](../litlupe-intellij-release/SKILL.md).

Use CLI tools and APIs from the repo root. Keep intermediates in `$out` from `mktemp -d`. Use the [read-only verifier](references/preflight.md#npm-access) for private npm reads. Only the owner handles token setup, sign-in and approval. Never open a browser, ask for secrets or store tokens, 2FA codes or approval links.

## Release steps

1. [Prepare](references/preflight.md) all four packages at one stable version with exact internal pins and one manifest. For versions through 1.0.1 use the tagged plan and tooling. For dry runs, report checks, blockers and next steps, then stop.
2. [Stage once](references/publish.md) via GitHub Actions. Verify all four downloads against the original manifest. [Ask the owner once](references/publish.md#review-and-approval) to batch approve exactly those four on npmjs.com with one 2FA challenge when available. Never approve for them.
3. After owner confirmation, [verify publication](#public-verification). Stop on discrepancies or failed tests.
4. [Tag and publish on GitHub](references/publish.md#github-release) using the approved SHA even if `main` advanced.

**Resuming** — Recover the original manifest from the conversation or verified release asset if needed. Stop if missing. Never derive it from published hashes. Reconcile Actions, npm and GitHub. For [interrupted uploads](references/publish.md#interrupted-uploads), retry only verification until the outcome is known.

## Public verification

From a clean checkout of the approved SHA with frozen dependencies installed, run [the verifier](scripts/verify-public.mjs) with the verified staging summary. Use the script’s absolute path for older checkouts. Pass disjoint accepted summaries as separate arguments for multiple attempts.

```sh
node .agents/skills/litlupe-release/scripts/verify-public.mjs "$out/release-manifest.json" "$summary"
```

It polls metadata, `latest` and downloads for up to 15 minutes, verifies SHA-512 and [tests fresh installs](scripts/smoke.mjs) of all exact versions and the unpinned server. Test additional release-note quick starts in a fresh project.

For CI releases, fetch each version’s `dist.attestations.url`. Base64-decode the SLSA attestation’s `bundle.dsseEnvelope.payload` and match repository, workflow and commit. Skip signature audits, including `npm audit signatures`.

Use `--actions` only for an already public release missing its summary, after reconciling the run SHA, logs and registry with the original plan. Never use it for staging review.
