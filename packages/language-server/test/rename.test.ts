import type { TestContext } from 'vitest';
import type { TextDocumentEdit, WorkspaceEdit } from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { startStdioClient } from './stdio-client.js';

const app =
	'import "./nested/widget"; html`<x-widget></x-widget><x-${n}></x-${n}><x-__0_></x-__0_>`;';
const widget =
	'export class Widget extends HTMLElement {} customElements.define("x-\\u0077idget", Widget);';
const unsaved = '// ' + 'UNRELATED '.repeat(10) + '\n' + widget + '\nhtml`<x-__0_></x-__0_>`;';

async function fixture(t: TestContext, compilerBackend: string, legacy = false) {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-rename-'));
	const stdio = startStdioClient();
	t.onTestFinished(async () => {
		await stdio.dispose();
		rmSync(root, { recursive: true, force: true });
	});
	const { client } = stdio;
	mkdirSync(path.join(root, 'nested'));
	const file = (name: string, text: string) => {
		writeFileSync(path.join(root, name), text);
		return pathToFileURL(path.join(root, name)).href;
	};
	file(
		'tsconfig.json',
		'{"files":["app.ts"],"compilerOptions":{"module":"ESNext","moduleResolution":"Bundler"}}',
	);
	file('nested/tsconfig.json', '{}');
	const uri = file('app.ts', app);
	const target = file('nested/widget.ts', widget);
	const backends = new Set<string>();
	client.onNotification('litlupe/project', ({ backend }) => backends.add(backend));
	await client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(root).href,
		capabilities: {
			workspace: { workspaceEdit: { documentChanges: true } },
			experimental: { litlupe: 1, litlupeRenameDocumentChanges: !legacy },
		},
		initializationOptions: { compilerBackend },
	});
	await client.sendNotification('initialized', {});

	async function open(uri: string, text: string) {
		const ready = stdio.nextDiagnostics(uri);
		await client.sendNotification('textDocument/didOpen', {
			textDocument: { uri, languageId: 'typescript', version: 7, text },
		});
		await ready;
	}

	await open(uri, app);
	assert.ok(backends.has(compilerBackend === 'automatic' ? 'typescript71' : 'typescript6'));
	const rename = (name: string) =>
		client.sendRequest<WorkspaceEdit | null>('textDocument/rename', {
			textDocument: { uri },
			position: { line: 0, character: app.indexOf(name) + 1 },
			newName: 'x-new',
		});
	return { uri, target, open, rename, ...stdio };
}

function apply(edit: WorkspaceEdit, files: [string, number | null, string, string][]) {
	assert.equal(edit.changes, undefined);
	assert.equal(edit.documentChanges?.length, files.length);
	for (const [uri, version, text, expected] of files) {
		const change = (edit.documentChanges as TextDocumentEdit[]).find(
			(item) => item.textDocument.uri === uri,
		);
		assert.ok(change);
		assert.equal(change.textDocument.version, version);
		assert.equal(
			TextDocument.applyEdits(
				TextDocument.create(uri, 'typescript', version ?? 0, text),
				change.edits,
			),
			expected,
		);
	}
}

for (const backend of ['automatic', 'typescript6']) {
	test(`stdio ${backend} never edits stale nested buffers`, { timeout: 30000 }, async (t) => {
		const f = await fixture(t, backend);
		await f.open(f.target, widget);
		const ready = f.nextDiagnostics(f.target);
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.target, version: 8 },
			contentChanges: [{ text: unsaved }],
		});
		await ready;
		const edit = await f.rename('x-widget');
		if (edit) {
			assert.ok(!edit.changes, JSON.stringify(edit));
			apply(edit, [
				[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
				[f.target, 8, unsaved, unsaved.replace('x-\\u0077idget', 'x-new')],
			]);
		}
		// The disk copy contains no mention of this name. A template-only edit would be partial.
		const added = await f.rename('x-__0_');
		if (added) {
			apply(added, [
				[f.uri, 7, app, app.replaceAll('x-__0_', 'x-new')],
				[f.target, 8, unsaved, unsaved.replaceAll('x-__0_', 'x-new')],
			]);
		}
		await f.shutdown();
	});
	test(
		`stdio ${backend} rejects dynamic names and preserves expressions during literal rename`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend);
			assert.equal(await f.rename('x-${n}'), null);
			apply((await f.rename('x-__0_'))!, [[f.uri, 7, app, app.replaceAll('x-__0_', 'x-new')]]);
			apply((await f.rename('x-widget'))!, [
				[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
				[f.target, null, widget, widget.replace('x-\\u0077idget', 'x-new')],
			]);
			await f.shutdown();
		},
	);
}

test('published IntelliJ bridge still receives changes', { timeout: 30000 }, async (t) => {
	const f = await fixture(t, 'typescript6', true);
	const edit = await f.rename('x-widget');
	assert.equal(edit?.changes?.[f.uri].length, 2);
	assert.equal(edit?.changes?.[f.target].length, 1);
	await f.shutdown();
});
