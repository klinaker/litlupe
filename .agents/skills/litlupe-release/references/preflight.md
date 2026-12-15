# Prepare the candidate

Read `AGENTS.md`, [Releasing](../../../../README.md#releasing), `scripts/check-release.mjs` and `.github/workflows/release_npm.yml`.

- Review changes since the previous npm tag against root and package changelogs, READMEs, migration and editor guidance, `docs/` examples and release notes. Check links and anchors. Resolve feedback before the final dry run.
- If versions need changing, follow README versioning, including the preview. Review generated changelogs, manifests, internal ranges and lockfile through the normal PR process.
- Choose the Git tag and stable `latest` versions for `@litlupe/{web-component-analyzer,analyzer,ts-plugin,language-server}`. Identify unchanged packages. Exclude prereleases and the private root. Check public npm versions, local and remote tags and GitHub releases for conflicts.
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
jq -e --arg commit "$sha" 'select(length > 0) | {commit:$commit, packages:map({name,version,integrity})}' "$out/dry-run.json" > "$out/release-manifest.json"
node scripts/check-release.mjs "$(cat "$out/release-manifest.json")"
test -z "$(git status --porcelain)"
test "$sha" = "$(git rev-parse HEAD)"
```

Require the exact intended names and versions. Compare `pnpm -r pack --pack-destination "$out"` archives with dry-run SHA-512 hashes and file lists. Check registry, repo URL, resolved dependencies, README, license, built entry points, schema, workers and plugin bridge. Reject stray source, tests, fixtures and unresolved `workspace:` or `catalog:` ranges. Show the exact manifest in the dry-run response or pre-upload update for recovery.
