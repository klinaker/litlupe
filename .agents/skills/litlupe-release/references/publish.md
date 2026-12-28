# Stage once

Confirm clean HEAD matches remote `main` and the approved manifest. Run the [npm access check](preflight.md#npm-access) immediately before dispatch. Recheck public versions, Actions runs, tags and GitHub releases. If the candidate changed, review the delta, repeat [preflight](preflight.md) and confirm authorization covers the new plan.

## GitHub Actions

Use `gh api` to confirm that the GitHub environment `npm` restricts deployment to `main` and required reviewers are available. Confirm `release_npm.yml` uses `id-token: write` and stages packages with provenance. Fix gaps if authorized or stop and report.

From the verified checkout, save the reviewed manifest and dispatch once. `init` requires the original candidate directory with all four tarballs. The coordinator blocks existing release activity and records dispatch intent before the network call.

```sh
python3 scripts/release_npm.py init --out "$out"
python3 scripts/release_npm.py dispatch
python3 scripts/release_npm.py status
```

Confirm the new run's SHA before environment approval. Monitor through completion and inspect logs. Run `status` again, even after failure. It records each available attempt’s validated package entries and IDs separately, excluding unrelated fields. Never use Actions hashes as the approval baseline.

## Review and approval

```sh
python3 scripts/release_npm.py resume
```

Use the same [verification access](preflight.md#npm-access). The verifier requires `staged` for every ID. It polls `validating` with backoff for up to ten minutes. Errors, a timeout or inconsistent results require reconciliation. Retry only reads.

Verify all four distinct IDs together. The verifier compares the pending LitLupe list to the summary. Match each reported publisher to GitHub Actions and each ID to the run, logs and approved SHA. Stop on any discrepancy, additional candidate or missing evidence.

Send **one owner handoff** with the run link, commit, common version, `latest` tag and publisher, then one row per package with its exact name, stage ID, npm SHASUM and verified SHA-512. Include these [owner instructions](https://docs.npmjs.com/staged-publishing/) in brief.

- Open [Staged Packages](https://www.npmjs.com/settings/klinaker/staged-packages). Match each row and choose **Add to batch** only for those versions. Check **Batched** contains exactly four. Cancel on any mismatch. Choose **Approve (4)**, review the confirmation, then **Approve packages** and complete one 2FA challenge.
- If batch controls are unavailable, approve only those same IDs individually with 2FA in one session. Never approve for the owner.
- Keep the page open and report the per-package results. Successes publish independently. On failure, interruption or uncertain status, stop before retrying and follow [partial approval recovery](#partial-approval).

After the owner confirms all four approvals, run [full public verification](../SKILL.md#public-verification) and repeat `--preflight` to confirm no pending LitLupe stages remain.

## Interrupted uploads

Run `status` and reconcile pending IDs with `node scripts/verify-staged.mjs --view <id>`, public metadata, logs and summaries. A view alone cannot verify a download. A timeout or stale `latest` can follow acceptance. Retry reads only until certain. Never repeat an upload to recover a missing artifact or resolve a delay.

Never approve an incomplete batch. If any version is public, follow [partial approval](#partial-approval). Stop for a recovery decision if the remaining stages cannot be verified.

### One authorized replacement run

Only for a confirmed failed upload with **nothing published**, have the owner reject every remaining ID from that upload. Keep the dispatch marker and all attempt files. The coordinator deliberately blocks a second `dispatch`.

1. Run `python3 scripts/release_npm.py status` again. Require all runs completed, all four versions unpublished, no pending stages, no tag or release, and the original manifest intact. Stop on any uncertainty.
2. Obtain explicit authorization for one replacement upload. Repeat the [environment checks](#github-actions). Set `state` to the directory printed by `status`. From the same clean checkout, run this once using the original four-package manifest.

```sh
set -e
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
test "$(git rev-parse HEAD)" = "$(git ls-remote origin refs/heads/main | cut -f1)"
manifest=$(cat "$state/release-manifest.json")
node scripts/verify-staged.mjs --preflight
gh workflow run release_npm.yml --repo klinaker/litlupe --ref main -f "manifest=$manifest"
```

Confirm the new run's SHA before environment approval. Even if dispatch times out, use only `status` to discover the new run by commit and save its summary separately. Once complete, run `resume` and match every pending ID to the replacement run before [owner handoff](#review-and-approval). Retain those IDs for [ambiguous public attempts](#partial-approval).

### Partial approval

Run `status` then `resume` without `--approved`. The script checks published and pending subsets separately against the original plan and requires their union to cover it exactly. It skips consumer tests until everything is public. If more than one attempt contains a now-public version, match the accepted stage ID against owner results and the run in provenance. Supply `--accepted-id ID` for each ambiguous package on subsequent verification and publication commands. Stop on uncertainty.

Repeat the [owner handoff](#review-and-approval) for only the verified pending IDs, adjusting the batch count. Use individual approval for a single ID. Never resubmit accepted versions. A bad public version needs a corrective release. After owner confirmation run [full verification](../SKILL.md#public-verification).

## GitHub release

After authorization and review of the generated notes, run `python3 scripts/release_npm.py publish`. It repeats public checks and consumer tests, then reconciles the annotated tag, changelog notes, Actions links and any matching draft. It verifies the original manifest byte for byte before making a draft public and checks the public latest release. Resume with the same command after an interruption. Stop on conflicts. Never move a tag or overwrite an asset.

Check the package links against registry metadata and the tagged changelog. Report the URL and remaining work. Discard temporary files after handoff and retain the original state directory.
