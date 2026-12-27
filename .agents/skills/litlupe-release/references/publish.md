# Stage once

Confirm clean HEAD matches remote `main` and the approved manifest. Run the [npm access check](preflight.md#npm-access) immediately before dispatch. Recheck public versions, Actions runs, tags and GitHub releases. If the candidate changed, review the delta, repeat [preflight](preflight.md) and confirm authorization covers the new plan.

## GitHub Actions

Use `gh api` to confirm that the GitHub environment `npm` restricts deployment to `main` and required reviewers are available. Confirm `release_npm.yml` uses `id-token: write` and stages packages with provenance. Fix gaps if authorized or stop and report.

Dispatch once. Confirm the new run's `headSha` against the plan before environment approval. Monitor through completion and inspect logs. Download the summary by run ID and attempt into a fresh directory, even after failure.

```sh
gh workflow run release_npm.yml --repo klinaker/litlupe --ref main -f manifest="$(jq -c . "$out/release-manifest.json")"
```

```sh
set -e
artifact=$(mktemp -d)
gh run download "$run" -n "npm-staging-$attempt" -D "$artifact"
summary="$artifact/pnpm-publish-summary.json"
test -s "$summary"
```

## Review and approval

From the reviewed checkout use the same [verification access](preflight.md#npm-access) and independent original manifest. Never use hashes from Actions as the approval baseline.

```sh
node scripts/verify-staged.mjs "$out/release-manifest.json" "$summary"
```

The verifier requires npm status `staged` for every ID. If npm reports `validating`, wait for validation to finish and retry verification of the same IDs. Never repeat the upload to resolve a validation delay.

Verify all four distinct IDs together. The verifier compares the pending LitLupe list to the summary. Match each reported publisher to GitHub Actions and each ID to the run, logs and approved SHA. Stop on any discrepancy, additional candidate or missing evidence.

Send **one owner handoff** with the run link, commit, common version, `latest` tag and publisher, then one row per package with its exact name, stage ID, npm SHASUM and verified SHA-512. Include these [owner instructions](https://docs.npmjs.com/staged-publishing/) in brief.

- Open [Staged Packages](https://www.npmjs.com/settings/klinaker/staged-packages). Match each row and choose **Add to batch** only for those versions. Check **Batched** contains exactly four. Cancel on any mismatch. Choose **Approve (4)**, review the confirmation, then **Approve packages** and complete one 2FA challenge.
- If batch controls are unavailable, approve only those same IDs individually with 2FA in one session. Never approve for the owner.
- Keep the page open and report the per-package results. Successes publish independently. On failure, interruption or uncertain status, stop before retrying and follow [partial approval recovery](#partial-approval).

After the owner confirms all four approvals, run [full public verification](../SKILL.md#public-verification) and repeat `--preflight` to confirm no pending LitLupe stages remain.

## Interrupted uploads

- Never rerun to recover a missing artifact. Reconcile the pending IDs reported by `node scripts/verify-staged.mjs --preflight` (fails while stages remain), `node scripts/verify-staged.mjs --view <id>`, public metadata, logs and summaries. A view alone cannot verify a download. A timeout or stale `latest` can follow acceptance. Retry reads only until certain.
- Never start approvals with an incomplete set. Recursive staging can resubmit pending versions. For incomplete or unverifiable stages, arrange owner rejection of the affected pending IDs before restaging. Confirm removal and repeat preflight. Redispatch only with authorization, unchanged `main` and the complete original four-package plan. If any version is public, follow [partial approval](#partial-approval) below. Stop for a recovery decision if the remaining stages cannot be verified.

### Partial approval

Keep the original manifest and raw summaries unchanged. Record each attempt's directory. Reconcile results by stage ID with npm. Stop on uncertainty. For each attempt, set `acceptedIds` to a JSON array of confirmed published IDs and save only their original entries in a separate file. Omit attempts with no accepted IDs.

```sh
set -e
accepted=$(mktemp)
jq -e --argjson ids "$acceptedIds" '
  {publishedPackages: [.publishedPackages[] | select(.stageId as $id | $ids | index($id))]}
  | select((.publishedPackages | map(.stageId) | sort) == ($ids | sort) and ($ids | length) > 0)
' "$summary" > "$accepted"
```

While versions remain pending, check public metadata, `latest` and downloaded hashes for the accepted subset. Include every accepted file after `--partial`. This skips installs and cannot complete the release.

```sh
node .agents/skills/litlupe-release/scripts/verify-public.mjs "$out/release-manifest.json" --partial "$accepted"
```

When recovering from an interruption, save only the remaining pending summary entries in the same summary format in `$pending`. Recheck those IDs against the unmodified manifest.

```sh
node scripts/verify-staged.mjs "$out/release-manifest.json" --partial "$pending"
```

Require the accepted and pending sets together to cover the plan exactly. Repeat the [owner handoff](#review-and-approval) for only the verified pending IDs, adjusting the batch count to the remaining set. Use individual approval for a single ID. Never resubmit accepted versions. A bad public version needs a corrective release.

After approval, update each accepted file from its raw summary. Run [full verification](../SKILL.md#public-verification) with the original manifest and all accepted files, **without** `--partial`. Every planned version must occur exactly once. Require fresh consumer tests before tagging.

## GitHub release

After public verification and authorization, check local and remote tags, releases and partial drafts. Skip matching completed steps. Stop on conflicts. Never move a tag or overwrite an asset. Use the root changelog entry grouped by component. Include verification results and any Actions run URLs in the reviewed `$out/notes.md`. Attach only the approved manifest.

```sh
set -e
sha=$(jq -er .commit "$out/release-manifest.json")
version=$(jq -er '[.packages[].version] | unique | select(length == 1) | .[0]' "$out/release-manifest.json")
tag="v$version"
git tag -a "$tag" "$sha" -m "LitLupe $version"
git push origin "refs/tags/$tag"
test "$(git ls-remote origin "refs/tags/$tag^{}" | cut -f1)" = "$sha"
echo "Creating release $tag"
gh release create "$tag" "$out/release-manifest.json" --verify-tag --title "LitLupe $version" --notes-file "$out/notes.md"
echo "Checking published manifest"
gh release download "$tag" -p release-manifest.json -O - | cmp - "$out/release-manifest.json"
```

Confirm the public latest release via `gh api repos/klinaker/litlupe/releases/latest`. Check the package links against registry metadata and the tagged changelog with `git show "$tag:CHANGELOG.md"`. Report the release URL and remaining work. Discard temporary files only after verification and handoff.
