# Prepare the candidate

Read `AGENTS.md`, `scripts/check-release.mjs` and `.github/workflows/release_npm.yml`.

- Review changes since the previous npm tag against root and package changelogs, READMEs, migration and editor guidance, `docs/` examples and release notes. Check links and anchors. Resolve feedback before the final dry run.
- Preview with `pnpm version -r --dry-run` before applying pending intents. The fixed group must move together from the highest current version by the largest requested bump, including packages without changes. Apply with `pnpm version -r` only when preparing the bump. Check `pnpm change check` after applying it. Review manifests, generated package changelogs, ledger and lockfile. Replace empty package entries with a brief alignment note and format the ledger with `pnpm exec oxfmt --write .changeset/ledger.yaml`. Write one root changelog entry grouped by affected component and include it in the same PR. Replace the Unreleased marker with the release date when finalizing the candidate.
- Use one `v<version>` tag and the same stable `latest` version for all four packages in `@litlupe/{web-component-analyzer,analyzer,ts-plugin,language-server}`. Exclude prereleases and the private root. Check public npm versions, local and remote tags and GitHub releases for conflicts.
- Confirm `origin` is `klinaker/litlupe`. Fetch and fast-forward a clean `main` or clone afresh. Compare the tested PR tree with the merge. Check CI on the release SHA for Node, Kotlin, verifiers and both advisory IDE steps. Distinguish manual skips from failures. Run `pnpm test:ide` only on explicit request.

## npm access

Before dispatch, run `node scripts/verify-staged.mjs --preflight` with npm 11.15+ from the reviewed checkout. Require `klinaker` and no pending LitLupe stages. Stop and reconcile any extras, including test prereleases. Leave rejection to the owner. Never include a test upload in an approval request.

The default uses the owner's read-only macOS Keychain token. For missing or expired access, point the owner to [setup and rotation](../../../../README.md#npm-verification-access). Alternatively, use `node scripts/verify-staged.mjs --npm-login --preflight` with the owner's existing npm session. Keep `--npm-login` first for all subsequent verifier commands in that mode. Never extract the token yourself or pass it to builds, Actions or public verification. A dry run alone needs no private access.

## Final dry run

Use the repo's Node and pinned pnpm. Keep Git checks enabled.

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
node scripts/check-release.mjs > "$out/release-manifest.json"
echo "Packing archives for independent verification"
pnpm -r pack --pack-destination "$out"
test -z "$(git status --porcelain)"
test "$sha" = "$(git rev-parse HEAD)"
```

Require all four names exactly once at the shared version. Check that internal `workspace:*` references packed as that exact version. Compare each archive’s SHA-512 against the manifest and inspect its file list with `tar -tzf`. Check registry, repo URL, resolved dependencies, README, license, built entry points, schema, workers and plugin bridge. Reject stray source, tests, fixtures and unresolved `workspace:` or `catalog:` ranges. Show the exact manifest in the dry-run response or pre-upload update for recovery.
