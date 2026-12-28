---
name: litlupe-intellij-release
description: Prepare, build, sign or verify LitLupe IntelliJ plugin releases for macOS ARM64, Linux ARM64 and Linux x64. Stop before Marketplace upload.
---

# Release LitLupe for IntelliJ

Follow the requested phases. A full IntelliJ release includes native builds, local signing, signed editor acceptance and delivery of verified ZIPs. Leave Marketplace submission to the owner.

## Select the release

- For IntelliJ alone, use the requested commit or current verified `main`. Pin the latest compatible public `@litlupe/language-server` for signed tests. If none qualifies, ask before starting an npm release.
- For a combined release, use the commit and verified server version from [`$litlupe-release`](../litlupe-release/SKILL.md).
- Check the independent plugin version and change notes in [build.gradle.kts](../../../intellij/build.gradle.kts). Record the exact SHA and review [IntelliJ CI](../../../.github/workflows/intellij.yml), including the editor run and scenario count.

## Build and sign

Follow [Coordinated native release](../../../intellij/README.md#coordinated-native-release) from the verified checkout. Use the independent npm manifest for the selected public server. If necessary, recover the verified manifest asset for its npm tag. Check the server’s public version and integrity before dispatch.

Use `prepare` on the configured signing Mac, then dispatch [the workflow](../../../.github/workflows/release_intellij.yml) once on main. Ask before incurring charges. Check the run, attempt, SHA and native host digests. Both Linux hosts must stay alive through signing and acceptance. Treat the unsigned and signed archives and public certificate as public. Keep logs, screenshots, local paths and credentials out of transfers.

Use `review` to compare with the local references and stop on unexplained differences. Review all unsigned digests before passing the review file’s SHA-256 to `sign`. Keep signing credentials off runners and out of Gradle. Check `status` after interruption. Resume only on the same hosts and attempt.

## Verify and deliver

Require [signed editor tests](../../../intellij/README.md#test-a-signed-zip-with-a-public-npm-release) on all original build hosts. Require every [CI scenario](../../../scripts/ide_e2e_summary.py), byte-identical installed files and the signed digest and public server integrity in every fresh `versions.txt`.

Run `deliver` after success. Report commit, exact server version, per-target unsigned and signed SHA-256, test results, delivery paths and run links. Post evidence to the release issue only when requested. After handoff use `cleanup` for that attempt. Never submit to Marketplace.
