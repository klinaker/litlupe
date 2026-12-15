#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 && $# != 3 ]]; then
  echo "Usage: $0 <fixture-dir> [<signed.zip> <server-version>]" >&2
  exit 2
fi
root=$1
workspace=$PWD
server=packages/language-server
lit=$(node -p "require('./$server/node_modules/lit/package.json').version")
ts=$(node -p "require('./$server/node_modules/typescript/package.json').version")

mkdir -p "$root"
cp -R intellij/src/testLitLupeUi/fixture "$root/project"
echo '@litlupe:registry=https://registry.npmjs.org/' > "$root/project/.npmrc"
if [[ $# == 3 ]]; then
  version=$3
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Expected an exact stable server version" >&2; exit 1; }
  cp "$2" "$root/release.zip"
  bash intellij/release.sh verify "$root/release.zip" | tee "$root/release.txt"
  cd "$root/project"
  package="@litlupe/language-server@$version"
else
  echo "Building the server and its workspace dependencies"
  pnpm --filter '@litlupe/language-server...' run build
  echo "Packing workspace dependencies"
  mkdir -p "$root/tarballs"
  pnpm --filter '@litlupe/language-server...' pack --pack-destination "$root/tarballs" > "$root/pack.log" || { cat "$root/pack.log"; exit 1; }
  cd "$root/project"
  analyzer=(../tarballs/litlupe-analyzer-*.tgz)
  wca=(../tarballs/litlupe-web-component-analyzer-*.tgz)
  npm pkg set "overrides.@litlupe/analyzer=file:$analyzer" "overrides.@litlupe/web-component-analyzer=file:$wca"
  packed=(../tarballs/litlupe-language-server-*.tgz)
  package=${packed[0]}
fi

echo "Installing $package with Lit $lit and TypeScript $ts"
npm install --prefer-offline --ignore-scripts --no-audit --no-fund --save-exact -D "$package" "lit@$lit" "typescript@$ts"

echo "Checking package versions, installed paths and sources"
node --input-type=module - "$workspace" "$lit" "$ts" "${3:-}" <<'JS' | tee "$root/versions.txt"
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const [, , workspace, lit, ts, published] = process.argv;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const lock = json('package-lock.json').packages;
let consumer = resolve('package.json');
for (const name of ['language-server', 'analyzer', 'web-component-analyzer']) {
  const dir = 'node_modules/@litlupe/' + name;
  const {version, resolved, integrity} = lock[dir];
  console.log(name, version, resolved, integrity);
  assert.equal(json(dir + '/package.json').version, version);
  if (published) {
    if (name === 'language-server') assert.equal(version, published);
    assert.equal(resolved, 'https://registry.npmjs.org/@litlupe/' + name + '/-/' + name + '-' + version + '.tgz');
    assert.match(integrity, /^sha512-/);
  } else {
    assert.equal(version, json(workspace + '/packages/' + name + '/package.json').version);
    assert.equal(resolved, 'file:../tarballs/litlupe-' + name + '-' + version + '.tgz');
  }
  if (name === 'language-server') {
    assert.equal(realpathSync('node_modules/.bin/litlupe-lsp'), resolve(dir, 'lib/cli.js'));
  } else {
    assert.ok(createRequire(consumer).resolve('@litlupe/' + name).startsWith(resolve(dir) + '/'));
  }
  consumer = resolve(dir, 'package.json');
}
assert.equal(json('node_modules/typescript/package.json').version, ts);
assert.equal(json('node_modules/lit/package.json').version, lit);
console.log('Node', process.version, 'Lit', lit, 'TypeScript', ts, 'native TypeScript', json('node_modules/typescript-7.1/package.json').version);
JS
if [[ $# == 3 ]]; then cat "$root/release.txt" >> "$root/versions.txt"; fi
