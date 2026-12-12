import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';

import { findProjectConfig } from '../lib/server.js';

test('the nearest tsconfig.json or jsconfig.json is the project root', (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-config-'));
	t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const nested = path.join(root, 'pkg');
	mkdirSync(nested);
	writeFileSync(path.join(root, 'tsconfig.json'), '{}');
	writeFileSync(path.join(nested, 'jsconfig.json'), '{}');
	writeFileSync(path.join(nested, 'app.js'), '');

	assert.equal(findProjectConfig(path.join(nested, 'app.js')), path.join(nested, 'jsconfig.json'));
	assert.equal(findProjectConfig(path.join(root, 'app.ts')), path.join(root, 'tsconfig.json'));

	writeFileSync(path.join(nested, 'tsconfig.json'), '{}');
	assert.equal(findProjectConfig(path.join(nested, 'app.js')), path.join(nested, 'tsconfig.json'));

	const bare = mkdtempSync(path.join(tmpdir(), 'lit-config-bare-'));
	t.onTestFinished(() => rmSync(bare, { recursive: true, force: true }));
	assert.equal(findProjectConfig(path.join(bare, 'app.js')), undefined);
});
