---
name: litlupe-release
description: Prepare, dry-run, publish, resume or verify stable LitLupe npm and GitHub releases. Excludes JetBrains Marketplace.
---

# Release LitLupe

Follow only the requested phases. Publisher changes, merges, workflow dispatches, uploads, tag pushes and GitHub releases require user authorization. Honor approval already given for this plan. Keep IntelliJ packaging and signing separate.

Work from the repo root. Use a temporary directory (`$out`) for intermediate files. Never store tokens, 2FA codes or approval links.

On resume, recover the approved manifest from the conversation or verified release asset into a fresh `out=$(mktemp -d)` if needed. Reconcile with Actions, npm and GitHub. Stop if the original plan is missing. Never derive it from published hashes. For [interrupted uploads](references/publish.md#interrupted-uploads), retry only verification until the outcome is known.

1. **Prepare** using [preflight](references/preflight.md). For readiness or dry runs, report available checks, blockers and next action, then stop.
2. **Publish once** via [trusted publishing](references/publish.md).
3. **Verify** the full original plan using the checks below. Stop on discrepancies or failed tests.
4. **Tag and announce** only after verification passes. Follow [GitHub release](references/publish.md#github-release) using the approved SHA even if `main` advanced.

## Public verification

Run [the verifier](scripts/verify-public.mjs) from a clean checkout of the recorded commit with frozen dependencies installed. Use its absolute path if the checkout predates the skill. Supply the actual pnpm summary whenever available.

```sh
node .agents/skills/litlupe-release/scripts/verify-public.mjs "$out/release-manifest.json" "$out/pnpm-publish-summary.json"
```

For CI, verify npm provenance against the repo, workflow and commit. Only if Actions lacks a summary, match the run SHA, published names and versions in the logs to the plan and replace the last argument with `--actions`.

The verifier polls public metadata, `latest` and downloads with backoff for up to 15 minutes. It checks metadata and archive SHA-512 against the plan, then [tests fresh installs](scripts/smoke.mjs) of all four exact versions and the unpinned standalone server. Test additional release-note quick starts in a fresh project.
