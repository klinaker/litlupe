import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';

import { startStdioClient } from './stdio-client.js';

test('the server and CLI reuse compiled code between processes', async (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-compile-cache-'));
	const { NODE_COMPILE_CACHE: _, NODE_DISABLE_COMPILE_CACHE: __, ...inherited } = process.env;
	const env = { ...inherited, TMPDIR: root };
	const cache = path.join(root, 'node-compile-cache');
	const stdio = startStdioClient({ env });
	t.onTestFinished(async () => {
		await stdio.dispose();
		rmSync(root, { recursive: true, force: true });
	});
	await stdio.client.sendRequest('initialize', {
		processId: null,
		rootUri: null,
		capabilities: {},
	});
	await stdio.shutdown();
	assert.ok(existsSync(cache), 'server cache');

	rmSync(cache, { recursive: true });
	writeFileSync(path.join(root, 'sample.ts'), 'export {};');
	const cli = path.resolve(import.meta.dirname, '../../analyzer/cli.js');
	execFileSync(process.execPath, [cli, 'sample.ts'], { cwd: root, env });
	assert.ok(existsSync(cache), 'CLI cache');
});
