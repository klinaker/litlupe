# Prepare the candidate

Read `AGENTS.md`, [Releasing](../../../../README.md#releasing), `scripts/check-release.mjs` and `.github/workflows/release_npm.yml`.

- Review changes since the previous npm tag against root and package changelogs, READMEs, migration and editor guidance, `docs/` examples and release notes. Check links and anchors. Resolve feedback before the final dry run.
- Preview with `pnpm version -r --dry-run` before applying pending intents. The fixed group must move together from the highest current version by the largest requested bump, including packages without changes. Apply with `pnpm version -r` only when preparing the bump. Check `pnpm change check` after applying it. Review manifests, generated package changelogs, ledger and lockfile. Replace empty package entries with a brief alignment note and format the ledger with `pnpm exec oxfmt --write .changeset/ledger.yaml`. Write one root changelog entry grouped by affected component and include it in the same PR. Replace the Unreleased marker with the release date when finalizing the candidate.
- Use one `v<version>` tag and the same stable `latest` version for all four packages in `@litlupe/{web-component-analyzer,analyzer,ts-plugin,language-server}`. Exclude prereleases and the private root. Check public npm versions, local and remote tags and GitHub releases for conflicts.
- Confirm `origin` is `klinaker/litlupe`. Fetch and fast-forward a clean `main` or clone afresh. Compare the tested PR tree with the merge. Check CI on the release SHA for Node, Kotlin, verifiers and both advisory IDE steps. Distinguish manual skips from failures. Run `pnpm test:ide` only on explicit request.

## Final dry run

Use the repo's Node and pinned pnpm. Stop unless `pnpm config get @litlupe:registry` returns unset or `https://registry.npmjs.org/`. Keep Git checks enabled.

```sh
set -e
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
sha=$(git rev-parse HEAD)
test "$sha" = "$(git ls-remote origin refs/heads/main | cut -f1)"
echo "Checking $sha"
pnpm install --frozen-lockfile
pnpm check
pnpm test:packed
out=$(mktemp -d)
echo "Saving dry run to $out"
pnpm stage publish -r --dry-run --tag latest --access public --registry=https://registry.npmjs.org/ --json > "$out/dry-run.json"
jq -e --arg commit "$sha" 'select(length == 4) | {commit:$commit, packages:map({name,version,integrity})}' "$out/dry-run.json" > "$out/release-manifest.json"
node scripts/check-release.mjs "$(cat "$out/release-manifest.json")"
test -z "$(git status --porcelain)"
test "$sha" = "$(git rev-parse HEAD)"
```

Require all four names exactly once at the shared version. Check that internal `workspace:*` references packed as that exact version. Compare `pnpm -r pack --pack-destination "$out"` archives with dry-run SHA-512 hashes and file lists. Check registry, repo URL, resolved dependencies, README, license, built entry points, schema, workers and plugin bridge. Reject stray source, tests, fixtures and unresolved `workspace:` or `catalog:` ranges. Show the exact manifest in the dry-run response or pre-upload update for recovery.
