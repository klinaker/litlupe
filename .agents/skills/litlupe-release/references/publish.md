# Publish once

Before upload, confirm clean HEAD matches remote `main` and the approved plan. Recheck npm versions, tags and GitHub releases. Never repeat an active or accepted upload. If the candidate changed, review the delta, repeat [preflight](preflight.md) and confirm authorization covers the new plan.

## GitHub Actions

Verify the `npm` environment restricts deployment to `main` and required reviewers are available. Check the workflow for `id-token: write` and `--provenance`. Each planned package needs a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) allowing direct GitHub Actions publication from `klinaker/litlupe`, workflow `release_npm.yml`, environment `npm`. Fix gaps if authorized or stop and report.

`gh workflow run release_npm.yml --repo klinaker/litlupe --ref main` **publishes directly**. Dispatch once. Verify the new run's `headSha` against the plan before environment approval. Monitor through completion. Inspect logs and download the summary by run ID and attempt. Keep retries in separate temporary directories.

```sh
gh run download "$run" -n "npm-publication-$attempt" -D "$out"
```

Reconcile any wrong SHA, failure or uncertainty before further changes. A failed artifact upload can follow successful publication. Never rerun the job to recover an artifact.

## Explicitly authorized local exception

Explain the lack of Actions provenance. Confirm identity with `pnpm whoami --registry=https://registry.npmjs.org/`. Preserve any existing summary, then run `pnpm publish -r --tag latest --access public --registry=https://registry.npmjs.org/ --report-summary` once. Monitor that process while the owner handles browser 2FA. Move the new `pnpm-publish-summary.json` into `$out`.

## Interrupted uploads

- Placeholders, stale `latest`, 404s or timeouts can follow acceptance. Retry verification only. Reconcile metadata, downloads, staging, logs and summaries. A bad published version needs a corrective release.
- Resume only authorized, confirmed missing versions after a fresh dry run at the original SHA selects exactly their approved versions and hashes. If `main` advanced, never redispatch. Agree on recovery with the owner.
- Combine actual `publishedPackages` entries if every attempt has a summary. Otherwise match each summary to its subset and account for CI uploads from logs. Keep the original plan intact for full verification.

## GitHub release

After public verification and authorization, check local and remote tags, releases and partial drafts. Skip matching completed steps. Stop on conflicts. Never move a tag or overwrite an asset. Include verification results and any Actions run URLs in the reviewed `$out/notes.md`. Attach only the approved manifest.

```sh
set -e
sha=$(jq -er .commit "$out/release-manifest.json")
tag="v${version:?set the agreed release version}"
git tag -a "$tag" "$sha" -m "LitLupe $version"
git push origin "refs/tags/$tag"
test "$(git ls-remote origin "refs/tags/$tag^{}" | cut -f1)" = "$sha"
echo "Creating release $tag"
gh release create "$tag" "$out/release-manifest.json" --verify-tag --title "LitLupe $version" --notes-file "$out/notes.md"
echo "Checking published manifest"
gh release download "$tag" -p release-manifest.json -O - | cmp - "$out/release-manifest.json"
```

Verify public visibility, latest status, package links and tagged changelog. Report the release URL and remaining work. Discard temporary files only after verification and handoff.
