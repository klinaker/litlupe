# Stage once

Confirm clean HEAD matches remote `main` and the approved manifest. Recheck public versions, pending stages, Actions runs, tags and GitHub releases. If the candidate changed, review the delta, repeat [preflight](preflight.md) and confirm authorization covers the new plan.

## GitHub Actions

Verify the `npm` environment restricts deployment to `main` and required reviewers are available. Confirm `id-token: write`, provenance and stage-only [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for every planned package from `klinaker/litlupe`, workflow `release_npm.yml`, environment `npm`. Require 2FA, disallow tokens and leave direct publishing and dist-tag management disabled. Fix gaps if authorized or stop and report.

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

From the reviewed checkout with an authenticated npm CLI (11.15+), use the independent original manifest. Never use hashes from Actions as the approval baseline.

```sh
node scripts/verify-staged.mjs "$out/release-manifest.json" "$summary"
```

The verifier requires npm status `staged` for every ID. If npm reports `validating`, wait for validation to finish and retry verification of the same IDs. Never repeat the upload to resolve a validation delay.

Verify all four distinct IDs together before requesting any approval. Cross-check the publisher and Actions run with npm and the logs. Stop on any discrepancy, additional candidate or missing evidence. Present the exact IDs, names, versions, tag and verified hashes.

Approval publishes immediately. Ask the owner to approve only the current step with 2FA on npm. Wait for confirmation and use [partial public verification](#partial-approval) on the cumulative published IDs after each of the first two steps. Stop until each dependency is publicly downloadable at the exact version and hash in the manifest.

1. Approve `@litlupe/web-component-analyzer`.
2. Approve `@litlupe/analyzer`.
3. Approve `@litlupe/language-server` and `@litlupe/ts-plugin` in either order.

After all four approvals, run [full public verification](../SKILL.md#public-verification).

## Interrupted uploads

- Never rerun to recover a missing artifact. Reconcile `npm stage list`, `npm stage view <id>`, public metadata, logs and summaries. A timeout or stale `latest` can follow acceptance. Retry reads only until certain.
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

Require the accepted and pending sets together to cover the plan exactly. Resume in [dependency order](#review-and-approval), skipping verified public IDs. Verify public dependencies before requesting each remaining approval. Never resubmit accepted versions. A bad public version needs a corrective release.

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

Verify public visibility, latest status, package links and tagged changelog. Report the release URL and remaining work. Discard temporary files only after verification and handoff.
