#!/usr/bin/env bash
set -euo pipefail

# pnpm combines every listed OS with every listed CPU, so stage each OS separately.
install_server() {
  local stage="$1/$2" os=$2 cpus=$3
  echo "Staging the language server for $os ($cpus)"
  mkdir -p "$stage"
  cp package.json pnpm-lock.yaml pnpm-workspace.yaml "$stage/"
  cat >> "$stage/pnpm-workspace.yaml" <<YAML

nodeLinker: hoisted
supportedArchitectures:
  os: [$os]
  cpu: [$cpus]
YAML

  for pkg in packages/{language-server,analyzer,web-component-analyzer}; do
    mkdir -p "$stage/$pkg"
    cp "$pkg/package.json" "$stage/$pkg/"
  done
  pnpm --dir "$stage" --filter '@litlupe/language-server...' install --prod --frozen-lockfile --ignore-scripts
}

install_server "$1" darwin arm64
install_server "$1" linux 'arm64, x64'
