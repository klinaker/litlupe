#!/usr/bin/env bash
set -euo pipefail

# Keep the multi-platform install separate from the developer's node_modules.
stage=$1
mkdir -p "$stage"
cp package.json pnpm-lock.yaml pnpm-workspace.yaml "$stage/"
cat >> "$stage/pnpm-workspace.yaml" <<'YAML'

nodeLinker: hoisted
supportedArchitectures:
  os: [linux, darwin]
  cpu: [arm64, x64]
YAML

for pkg in packages/{language-server,analyzer,web-component-analyzer}; do
  mkdir -p "$stage/$pkg"
  cp "$pkg/package.json" "$stage/$pkg/"
done
pnpm --dir "$stage" --filter '@litlupe/language-server...' install --prod --frozen-lockfile --ignore-scripts
