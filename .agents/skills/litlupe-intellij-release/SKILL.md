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

Follow [Distribution](../../../intellij/README.md#distribution) from that SHA. Build only for macOS ARM64 (Apple Silicon), Linux ARM64 and Linux x64 on matching hosts. Keep the original unsigned build on each host for comparison.

Use local hosts where available. For missing targets, use standard GitHub-hosted runners on a temporary workflow branch. Check out the exact release SHA and keep each hosted job running through local signing and acceptance testing. Ask before incurring charges.

The workflow and ZIPs may be public before launch. Limit artifacts to inspected unsigned and signed ZIPs, checksums and the public certificate. Check archive contents and certificate identity before sharing. Exclude secrets, local paths, logs and screenshots.

Compare each incoming ZIP with the corresponding local build. Account for host-specific JAR metadata and stop on unexplained differences. Sign only on the configured Mac using the reviewed build-host SHA-256. Keep signing credentials off runners and out of Gradle.

## Verify and deliver

Return each signed ZIP to its build host. Run [signed editor tests](../../../intellij/README.md#test-a-signed-zip-with-a-public-npm-release) with the exact public server. Require every [CI scenario](../../../scripts/ide_e2e_summary.py), byte-identical installed files and the verified signed digest in every `versions.txt`. Stop on any mismatch.

Deliver the verified ZIPs and report the commit, exact public server version, per-target unsigned and signed SHA-256 digests, test results and run links. If the requested release issue calls for evidence, post these verified results there. After handoff, remove temporary branches and transfer artifacts.
