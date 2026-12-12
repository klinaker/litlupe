import type { TestContext } from 'vitest';

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import serverTypeScript from 'typescript';
import { test } from 'vitest';

import { selectTypeScript } from '../lib/typescript6-backend.js';

test('the TypeScript 6 backend uses Project TypeScript below 7, otherwise Bundled TypeScript 6', (t) => {
	const missing = mkdtempSync(path.join(tmpdir(), 'lit-ts-missing-'));
	t.onTestFinished(() => rmSync(missing, { recursive: true, force: true }));
	const missingModule = selectTypeScript(missing, serverTypeScript);
	assert.equal(missingModule.version, serverTypeScript.version);
	assert.equal(major(missingModule.version) < 7, true);

	const typescript7 = fakeTypeScript(t, '7.1.0');
	const fromTypeScript7 = selectTypeScript(typescript7, serverTypeScript);
	assert.equal(fromTypeScript7.version, serverTypeScript.version);

	const typescript5 = fakeTypeScript(t, '5.9.2');
	const fromTypeScript5 = selectTypeScript(typescript5, serverTypeScript);
	assert.equal(fromTypeScript5.version, '5.9.2');
});

function fakeTypeScript(t: TestContext, version: string): string {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-ts-'));
	t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const packageDir = path.join(root, 'node_modules', 'typescript');
	mkdirSync(packageDir, { recursive: true });
	writeFileSync(
		path.join(packageDir, 'package.json'),
		JSON.stringify({ name: 'typescript', version, main: 'index.js' }),
	);
	writeFileSync(
		path.join(packageDir, 'index.js'),
		`module.exports = { version: ${JSON.stringify(version)} };\n`,
	);
	return root;
}

function major(version: string): number {
	return Number.parseInt(version.split('.')[0] ?? '', 10);
}
