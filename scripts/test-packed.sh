#!/usr/bin/env bash
set -euo pipefail

scripts="$PWD/scripts"
server="$PWD/packages/language-server"
bridge="$PWD/intellij"
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
ts6=$(node -p "require('./packages/analyzer/node_modules/typescript/package.json').version")
ts71=$(node -p "require('./packages/analyzer/package.json').peerDependencies['typescript-7.1']")

echo "Packing built workspace packages"
pnpm -r pack --pack-destination "$consumer" > "$consumer/pack.log" || { cat "$consumer/pack.log"; exit 1; }
echo "Checking exact internal dependencies in packed manifests"
node --input-type=module - "$consumer" <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { versions, read } from './scripts/release-plan.mjs';

for (const [name, version] of versions) {
  const file = process.argv[2] + '/' + name.slice(1).replace('/', '-') + '-' + version + '.tgz';
  const packed = JSON.parse(execFileSync('tar', ['-xOzf', file, 'package/package.json']));
  const source = read('packages/' + name.split('/')[1] + '/package.json');
  for (const dep of Object.keys(source.dependencies ?? {})) {
    if (versions.has(dep)) assert.equal(packed.dependencies[dep], versions.get(dep), name + ' → ' + dep);
  }
}
JS
cd "$consumer"
echo '{"name":"packed-consumer","private":true,"type":"module"}' > package.json
echo '@litlupe:registry=https://registry.npmjs.org/' > .npmrc
echo 'const view = html`<div></div>`' > sample.ts

# Run before the parent installs the plugin and optional backend so neither can resolve here.
echo "Checking the standalone analyzers in a TypeScript 7 project"
mkdir cli-ts7
(
  cd cli-ts7
  cp ../package.json ../.npmrc ../sample.ts .
  wca=(../litlupe-web-component-analyzer-*.tgz)
  cat > pnpm-workspace.yaml <<YAML
overrides:
  '@litlupe/web-component-analyzer': file:$wca
YAML
  pnpm add --ignore-scripts -D ../litlupe-analyzer-*.tgz typescript@7.0.2
  pnpm peers check
  node --input-type=commonjs - "$ts6" <<'JS'
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

const analyzer = createRequire(require.resolve('@litlupe/analyzer'));
const wca = createRequire(analyzer.resolve('@litlupe/web-component-analyzer'));
assert.equal(require('typescript/package.json').version, '7.0.2');
assert.equal(analyzer('typescript/package.json').version, process.argv[2]);
assert.equal(wca('typescript/package.json').version, process.argv[2]);
assert.throws(() => analyzer.resolve('typescript-7.1/package.json'), { code: 'MODULE_NOT_FOUND' });

const { analyzeText, createTypeScript6TextOperation } = analyzer('@litlupe/web-component-analyzer');
const text = 'class MyElement extends HTMLElement {} customElements.define("my-element", MyElement);';
const operation = createTypeScript6TextOperation(text);
try {
  assert.equal(analyzeText(text, operation).results[0].componentDefinitions[0].tagName, 'my-element');
} finally {
  operation.close();
}
JS
  pnpm exec litlupe sample.ts --debug > cli.log
  grep -Fq 'Using TypeScript 6' cli.log
  grep -Fq 'Found 0 problems in 1 file' cli.log
)

echo "Installing tarballs with TypeScript $ts6"
npm install --ignore-scripts --no-audit --no-fund ./litlupe-{analyzer,web-component-analyzer,ts-plugin}-*.tgz "typescript@$ts6"

echo "Checking ESM APIs and tsserver plugin loading without the optional peer"
test ! -d node_modules/typescript-7.1
echo '{"strict":true}' > .litluperc.json
cat > consumer.mts <<'TS'
import { LitLupe } from '@litlupe/analyzer';
import { makeConfig, mergeConfig, readConfig } from '@litlupe/analyzer/config';
if (readConfig('.').strict !== true) throw Error('Packed config validation failed');
if (makeConfig(mergeConfig(readConfig('.'), {strict: true})).rules['no-unknown-tag-name'] !== 'warn') throw Error('Missing config API');
import { analyzeText } from '@litlupe/web-component-analyzer';
if (typeof LitLupe !== 'function' || typeof analyzeText !== 'function') throw Error('Missing API');
import init from '@litlupe/ts-plugin';
import plugin = require('@litlupe/ts-plugin');
import typescript from 'typescript';
if (init !== plugin || typeof plugin({ typescript }).create !== 'function') throw Error('Invalid plugin factory');
TS
cat > plugin.cts <<'TS'
import init = require('@litlupe/ts-plugin');
import typescript = require('typescript');
if (typeof init !== 'function' || typeof init({ typescript }).create !== 'function') throw Error('Invalid CommonJS plugin factory');
TS
tsc=(node_modules/.bin/tsc --strict --module nodenext --skipLibCheck false)
"${tsc[@]}" consumer.mts plugin.cts
node consumer.mjs
node plugin.cjs

echo "Checking packed HTML and CSS language services in native Node"
cp "$scripts/packed-language-services.mjs" .
node --test packed-language-services.mjs

echo "Checking the installed CLI"
cli=node_modules/.bin/litlupe
"$cli" sample.ts --debug > cli-ts6.log
grep -q 'Using TypeScript 6' cli-ts6.log
if "$cli" sample.ts --outFile missing/report.txt 2> error.log; then
  echo "Expected a failed report write to exit nonzero" >&2
  exit 1
fi
grep -q ENOENT error.log

echo "Checking missing CLI inputs"
echo 'previous report' > report.txt
expect_input_error() {
  local message=$1 status=0
  shift
  "$cli" "$@" --outFile report.txt > cli.log 2> error.log || status=$?
  test "$status" -eq 1
  grep -Fq "$message" error.log
  test ! -s cli.log
  test "$(cat report.txt)" = 'previous report'
}
expect_input_error 'missing.ts' missing.ts
expect_input_error 'missing.ts' sample.ts missing.ts
expect_input_error "Couldn't find any files to analyze" 'missing/*.ts'
"$cli" sample.ts 'missing/*.ts' > cli.log
grep -Fq 'Analyzing 1 file...' cli.log

echo "Checking the optional TypeScript $ts71 adapter"
npm install --ignore-scripts --no-audit --no-fund "typescript-7.1@npm:typescript@$ts71"
"$cli" sample.ts --debug > cli-ts71.log
grep -q 'Using TypeScript 7.1' cli-ts71.log
cat > adapter.mts <<'TS'
import { DefaultLitLupeContext, LitLupe } from '@litlupe/analyzer';
import { TypeScript71Compiler } from '@litlupe/analyzer/typescript71';
export function createAnalyzer(...args: ConstructorParameters<typeof TypeScript71Compiler>) {
  return new LitLupe(new DefaultLitLupeContext({ compiler: new TypeScript71Compiler(...args) }));
}
if (typeof TypeScript71Compiler !== 'function') throw Error('Missing adapter');
TS
"${tsc[@]}" --lib es2022,dom,esnext.disposable adapter.mts
node adapter.mjs

echo "Checking LitLupe tarball contents"
tar -tzf litlupe-language-server-*.tgz > contents.txt
for entry in lib/cli.js lib/analysis-worker.js README.md LICENSE.md; do
  grep -ix "package/$entry" contents.txt
done
if grep -E '^package/(node_modules|src|test)/' contents.txt; then exit 1; fi

test_consumer() {
  local mode=$1
  echo "Installing LitLupe in fresh $mode consumer"
  mkdir "$consumer/$mode"
  cd "$consumer/$mode"
  cp "$server"/test/fixture/missing-import/* .
  echo '{"name":"litlupe-consumer","private":true,"type":"module"}' > package.json
  cp ../.npmrc .
  analyzer=(../litlupe-analyzer-*.tgz)
  wca=(../litlupe-web-component-analyzer-*.tgz)
  package=(../litlupe-language-server-*.tgz)
  compiler=""
  case $mode in
    ts6) compiler=$ts6 ;;
    ts7|pnpm) compiler=$ts71 ;;
  esac
  if [[ $mode == pnpm ]]; then
    cat > pnpm-workspace.yaml <<YAML
overrides:
  '@litlupe/analyzer': file:$analyzer
  '@litlupe/web-component-analyzer': file:$wca
YAML
    pnpm add --ignore-scripts -D "$package" "typescript@$compiler"
  else
    npm pkg set "overrides.@litlupe/analyzer=file:$analyzer" "overrides.@litlupe/web-component-analyzer=file:$wca"
    npm install --ignore-scripts --no-audit --no-fund -D "$package" ${compiler:+"typescript@$compiler"}
  fi
  if [[ -n $compiler ]]; then
    test "$(node -p "require('./node_modules/typescript/package.json').version")" = "$compiler"
  else
    node -e "require('node:assert/strict').equal(require('./package.json').devDependencies.typescript, undefined)"
  fi
  bin=node_modules/.bin/litlupe-lsp
  installed=node_modules/@litlupe/language-server
  test "$("$bin" --version)" = "$(node -p "require('./$installed/package.json').version")"
  "$bin" --help | grep -q -- --stdio
  node -e "const pub=require('./$installed/package.json').publishConfig;require('node:assert/strict').deepEqual(pub,{access:'public',registry:'https://registry.npmjs.org/'})"
  echo "Checking both installed workers and real stdio requests in $mode"
  export LITLUPE_SERVER_SCRIPT="$(node -p "require('fs').realpathSync('$installed/lib/cli.js')")"
  export LITLUPE_FIXTURE_DIR="$(node -p 'process.cwd()')"
  (cd "$server" && node_modules/.bin/vitest run test/stdio.test.ts -t 'serves Lit operations')
}

# The consumers are independent, so test them together. Print each log in one piece.
pids=()
modes=(ts6 ts7 none pnpm)
for mode in "${modes[@]}"; do
  (test_consumer "$mode") > "$consumer/$mode.log" 2>&1 &
  pids+=($!)
done
failed=0
for i in "${!modes[@]}"; do
  wait "${pids[$i]}" || { echo "The ${modes[$i]} consumer failed" >&2; failed=1; }
  cat "$consumer/${modes[$i]}.log"
done
if [[ $failed -ne 0 ]]; then
  exit "$failed"
fi
if [[ ${LITLUPE_TEST_BRIDGE:-} == 1 ]]; then
  # Keep Gradle discovery serial so it reuses a single daemon instead of contending on intellij/.
  for mode in "${modes[@]}"; do
    echo "Resolving the installed bin through IntelliJ package discovery in $mode"
    (
      cd "$consumer/$mode"
      expected="$(node -p "require('fs').realpathSync('node_modules/@litlupe/language-server/lib/cli.js')")"
      "$bridge/gradlew" -p "$bridge" resolvePackedServer "-PpackedRoot=$PWD"
      test "$(cat resolved-server.txt)" = "$expected"
    )
  done
fi
