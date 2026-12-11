#!/usr/bin/env bash
set -euo pipefail

consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
ts6=$(node -p "require('./packages/analyzer/node_modules/typescript/package.json').version")
ts71=$(node -p "require('./packages/analyzer/package.json').peerDependencies['typescript-7.1']")

echo "Packing built workspace packages"
pnpm -r pack --pack-destination "$consumer" > "$consumer/pack.log" || { cat "$consumer/pack.log"; exit 1; }
cd "$consumer"
echo '{"name":"packed-consumer","private":true,"type":"module"}' > package.json
echo '@litlupe:registry=https://registry.npmjs.org/' > .npmrc
echo "Installing tarballs with TypeScript $ts6"
npm install --ignore-scripts --no-audit --no-fund ./*.tgz "typescript@$ts6"

echo "Checking ESM APIs and CJS bridge without the optional peer"
test ! -d node_modules/typescript-7.1
cat > consumer.mts <<'TS'
import { LitLupe } from '@litlupe/analyzer';
import { analyzeText } from '@litlupe/web-component-analyzer';
if (typeof LitLupe !== 'function' || typeof analyzeText !== 'function') throw Error('Missing API');
TS
tsc=(node_modules/.bin/tsc --strict --module nodenext --skipLibCheck false)
"${tsc[@]}" consumer.mts
node consumer.mjs
node -e "require('node:assert/strict').equal(typeof require('@litlupe/ts-plugin'), 'function')"

echo "Checking the installed CLI"
cli=node_modules/.bin/litlupe
echo 'const view = html`<div></div>`' > sample.ts
"$cli" sample.ts
if "$cli" sample.ts --outFile missing/report.txt 2> error.log; then
  echo "Expected a failed report write to exit nonzero" >&2
  exit 1
fi
grep -q ENOENT error.log

echo "Checking the optional TypeScript $ts71 adapter"
npm install --ignore-scripts --no-audit --no-fund "typescript-7.1@npm:typescript@$ts71"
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
