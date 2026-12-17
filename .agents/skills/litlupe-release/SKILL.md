---
name: litlupe-release
description: Prepare, dry-run, stage, resume or verify stable LitLupe npm and GitHub releases. Excludes JetBrains Marketplace.
---

# Release LitLupe

Follow only the requested phases. Get user authorization for external changes, including stage rejections, merges, workflow dispatches, uploads, tag pushes and GitHub releases. Honor approval already given for this plan. Keep IntelliJ packaging and signing separate.

Release all four public npm packages together at one stable version, with exact internal pins, one reviewed manifest, one Git tag and one GitHub release. The root changelog is the unified release history. For historical releases through 1.0.1, use the tagged plan and tooling for their original package sets.

Work from the repo root using CLI tools and APIs only. Never open a browser. If authentication is missing, ask the owner to sign in separately. Use a temporary directory (`$out`) for intermediate files. Never store tokens, 2FA codes or approval links.

On resume, recover the approved manifest from the conversation or verified release asset into a fresh `out=$(mktemp -d)` if needed. Reconcile with Actions, npm and GitHub. Stop if the original plan is missing. Never derive it from published hashes. For [interrupted uploads](references/publish.md#interrupted-uploads), retry only verification until the outcome is known.

1. **Prepare** using [preflight](references/preflight.md). For readiness or dry runs, report available checks, blockers and next action, then stop.
2. **Stage once** via [GitHub Actions](references/publish.md). Verify all four staged downloads against the original plan, then [ask the owner once](references/publish.md#review-and-approval) to approve all four with 2FA in one session. Never approve on their behalf.
3. **After approval**, verify the full original plan using the checks below. Stop on discrepancies or failed tests.
4. **Tag and announce** only after verification passes. Follow [GitHub release](references/publish.md#github-release) using the approved SHA even if `main` advanced.

## Public verification

Run [the verifier](scripts/verify-public.mjs) from a clean checkout of the recorded commit with frozen dependencies installed. Use its absolute path if the checkout predates the skill. Use the verified staging summary from the [attempt directory](references/publish.md#github-actions). For multiple attempts pass all disjoint accepted summaries as separate arguments. Staging records uploads only. Confirm approval and public availability separately.

```sh
node .agents/skills/litlupe-release/scripts/verify-public.mjs "$out/release-manifest.json" "$summary"
```

Skip signature audits, including `npm audit signatures`. For CI releases, fetch the URL in each version’s registry metadata (`dist.attestations.url`). Select the SLSA provenance entry in `attestations` and base64-decode `bundle.dsseEnvelope.payload`. Compare the reported repository, workflow and commit with the approved release.

For an already public release missing its summary, reconcile the run SHA, logs and registry with the original plan before using `--actions`. Never use it for staging review.

The verifier polls public metadata, `latest` and downloads with backoff for up to 15 minutes. It checks metadata and archive SHA-512 against the plan, then [tests fresh installs](scripts/smoke.mjs) of all four exact versions and the unpinned standalone server. Test additional release-note quick starts in a fresh project.
