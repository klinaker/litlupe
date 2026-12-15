#!/usr/bin/env bash
set -euo pipefail

root=$1
workspace=$PWD
server=packages/language-server
lit=$(node -p "require('./$server/node_modules/lit/package.json').version")
ts=$(node -p "require('./$server/node_modules/typescript/package.json').version")

echo "Building the server and its workspace dependencies"
pnpm --filter '@litlupe/language-server...' run build
echo "Packing workspace dependencies"
mkdir -p "$root/tarballs"
pnpm --filter '@litlupe/language-server...' pack --pack-destination "$root/tarballs" > "$root/pack.log" || { cat "$root/pack.log"; exit 1; }

echo "Installing packed LitLupe with Lit $lit and TypeScript $ts"
cp -R intellij/src/testLitLupeUi/fixture "$root/project"
cd "$root/project"
echo '@litlupe:registry=https://registry.npmjs.org/' > .npmrc
analyzer=(../tarballs/litlupe-analyzer-*.tgz)
wca=(../tarballs/litlupe-web-component-analyzer-*.tgz)
npm pkg set "overrides.@litlupe/analyzer=file:$analyzer" "overrides.@litlupe/web-component-analyzer=file:$wca"
npm install --prefer-offline --ignore-scripts --no-audit --no-fund --save-exact -D ../tarballs/litlupe-language-server-*.tgz "lit@$lit" "typescript@$ts"

echo "Checking package versions, installed paths and local tarballs"
node --input-type=module - "$workspace" "$lit" "$ts" <<'JS' | tee "$root/versions.txt"
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const [, , workspace, lit, ts] = process.argv;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const lock = json('package-lock.json').packages;
let consumer = resolve('package.json');
for (const name of ['language-server', 'analyzer', 'web-component-analyzer']) {
  const dir = 'node_modules/@litlupe/' + name;
  const version = json(workspace + '/packages/' + name + '/package.json').version;
  console.log(name, version);
  assert.equal(json(dir + '/package.json').version, version);
  assert.equal(lock[dir].resolved, 'file:../tarballs/litlupe-' + name + '-' + version + '.tgz');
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
