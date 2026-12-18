import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';

import { startStdioClient } from './stdio-client.js';

test.each(['typescript6', 'automatic'])(
	'real worker tracks disk declarations, global elements, config changes and unsaved overlays (%s)',
	{ timeout: 30_000 },
	async (compilerBackend) => {
		const directory = mkdtempSync(path.join(tmpdir(), 'lit-worker-watch-'));
		const element = path.join(directory, 'element.ts');
		const config = path.join(directory, 'tsconfig.json');
		writeFileSync(
			config,
			JSON.stringify({
				compilerOptions: { target: 'ES2022', strict: true, noEmit: true },
				include: ['*.ts'],
			}),
		);
		const definition = (type: string) =>
			`class GlobalElement extends HTMLElement { value!: ${type}; } customElements.define("x-global", GlobalElement);`;
		writeFileSync(element, definition('string'));
		const file = path.join(directory, 'app.ts');
		const text = 'html`<x-global .value=${"hello"}></x-global>`;';
		writeFileSync(file, text);
		const uri = pathToFileURL(file).href;
		const stdio = startStdioClient({
			script: path.resolve(import.meta.dirname, '../lib/cli.js'),
		});
		const { client } = stdio;
		const next = () => stdio.nextDiagnostics(uri);
		try {
			await client.sendRequest('initialize', {
				processId: null,
				rootUri: pathToFileURL(directory).href,
				capabilities: {},
				initializationOptions: {
					compilerBackend,
					strict: true,
					rules: { 'no-missing-import': 'off' },
				},
			});
			await client.sendNotification('initialized', {});
			let published = next();
			await client.sendNotification('textDocument/didOpen', {
				textDocument: { uri, version: 1, languageId: 'typescript', text },
			});
			assert.deepEqual((await published).diagnostics, []);
			published = next();
			writeFileSync(element, definition('number'));
			assert.ok(
				(await published).diagnostics.some((d) =>
					d.source?.includes('no-incompatible-type-binding'),
				),
			);
			published = next();
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri, version: 2 },
				contentChanges: [{ text: text.replace('"hello"', '123') }],
			});
			assert.deepEqual((await published).diagnostics, []);
			// Reloading tsconfig removes the global registration without editing the consumer.
			published = next();
			writeFileSync(
				config,
				JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, files: ['app.ts'] }),
			);
			assert.ok(
				(await published).diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')),
			);
			published = next();
			await client.sendNotification('workspace/didChangeConfiguration', {
				settings: {
					compilerBackend,
					strict: true,
					globalTags: ['x-global'],
					rules: { 'no-unknown-property': 'off', 'no-missing-import': 'off' },
				},
			});
			assert.deepEqual((await published).diagnostics, []);
			published = next();
			await client.sendNotification('workspace/didChangeConfiguration', {
				settings: { compilerBackend, strict: true, rules: { 'no-missing-import': 'off' } },
			});
			assert.ok(
				(await published).diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')),
			);
			await stdio.shutdown();
		} finally {
			await stdio.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	},
);
