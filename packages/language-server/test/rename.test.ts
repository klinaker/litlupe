import type { TestContext } from 'vitest';
import type { TextDocumentEdit, WorkspaceEdit } from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

async function fixture(
	t: TestContext,
	compilerBackend: string,
	legacy = false,
	initial: 'normal' | 'missing' | 'alias' | 'switch' = 'normal',
	nested = true,
) {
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
	if (nested) {
		file('nested/tsconfig.json', '{}');
	}
	const uri = file('app.ts', app);
	const target =
		initial === 'missing'
			? pathToFileURL(path.join(root, 'nested/widget.ts')).href
			: file('nested/widget.ts', widget);
	if (initial === 'alias' || initial === 'switch') {
		symlinkSync(path.join(root, 'nested/widget.ts'), path.join(root, 'linked.ts'));
		if (initial === 'alias') {
			file('tsconfig.json', '{"files":["app.ts","linked.ts"]}');
		}
	}
	const backends = new Set<string>();
	client.onNotification('litlupe/project', ({ backend }) => {
		backends.add(backend);
	});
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

	await open(
		uri,
		initial === 'alias' ? app.replace('"./nested/widget"', '"./linked"       ') : app,
	);
	assert.ok(backends.has(compilerBackend === 'automatic' ? 'typescript71' : 'typescript6'));
	const rename = (name: string) =>
		client.sendRequest<WorkspaceEdit | null>('textDocument/rename', {
			textDocument: { uri },
			position: { line: 0, character: app.indexOf(name) + 1 },
			newName: 'x-new',
		});
	return { root, uri, target, open, rename, ...stdio };
}

function apply(edit: WorkspaceEdit, files: [string, number | null, string, string][]) {
	assert.equal(edit.changes, undefined);
	assert.equal(edit.documentChanges?.length, files.length);
	for (const [uri, version, text, expected] of files) {
		const change: TextDocumentEdit | undefined = (edit.documentChanges as TextDocumentEdit[]).find(
			(item) => item.textDocument.uri === uri,
		);
		assert.ok(change);
		assert.equal(change.textDocument.version, version);
		assert.ok(change.edits.every((edit) => 'newText' in edit));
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
	test(
		`stdio ${backend} rejects partial rename with two editors for one file`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend, false, 'alias', false);
			const alias = pathToFileURL(path.join(f.root, 'linked.ts')).href;
			const registration = widget.replace('x-\\u0077idget', 'x-__0_');
			await f.open(f.target, registration);
			const linked = app.replace('"./nested/widget"', '"./linked"       ');
			const check = async () =>
				apply((await f.rename('x-__0_'))!, [
					[f.uri, 7, linked, linked.replaceAll('x-__0_', 'x-new')],
					[f.target, 7, registration, registration.replace('x-__0_', 'x-new')],
				]);
			await check();
			// The compiler now sees the disk registration through the second editor.
			// The first editor would be missing from the worker's rename plan.
			await f.open(alias, widget);
			assert.equal(await f.rename('x-__0_'), null);
			await f.client.sendNotification('textDocument/didClose', { textDocument: { uri: alias } });
			await check();
			await f.shutdown();
		},
	);
	test(
		`stdio ${backend} releases the old import when an open symlink changes target`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend, false, 'switch', false);
			const link = path.join(f.root, 'linked.ts');
			const uri = pathToFileURL(link).href;
			const text = unsaved.replace('x-\\u0077idget', 'x-other');
			await f.open(uri, text);
			apply((await f.rename('x-__0_'))!, [
				[f.uri, 7, app, app.replaceAll('x-__0_', 'x-new')],
				[uri, 7, text, text.replaceAll('x-__0_', 'x-new')],
			]);
			const other = path.join(f.root, 'other.ts');
			writeFileSync(other, 'export {};');
			rmSync(link);
			symlinkSync(other, link);
			const ready = f.nextDiagnostics(f.uri);
			await f.client.sendNotification('workspace/didChangeWatchedFiles', {
				changes: [{ uri, type: 2 }],
			});
			await ready;
			const check = async () =>
				apply((await f.rename('x-widget'))!, [
					[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
					[f.target, null, widget, widget.replace('x-\\u0077idget', 'x-new')],
				]);
			await check();
			await f.client.sendNotification('textDocument/didChange', {
				textDocument: { uri, version: 8 },
				contentChanges: [{ text: '// edited\n' + text }],
			});
			await check();
			await f.shutdown();
		},
	);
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
		assert.ok(edit);
		assert.ok(!edit.changes, JSON.stringify(edit));
		apply(edit, [
			[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
			[f.target, 8, unsaved, unsaved.replace('x-\\u0077idget', 'x-new')],
		]);
		// The disk copy contains no mention of this name. A template-only edit would be partial.
		const added = await f.rename('x-__0_');
		assert.ok(added);
		apply(added, [
			[f.uri, 7, app, app.replaceAll('x-__0_', 'x-new')],
			[f.target, 8, unsaved, unsaved.replaceAll('x-__0_', 'x-new')],
		]);
		writeFileSync(new URL(f.target), unsaved);
		await f.client.sendNotification('textDocument/didSave', { textDocument: { uri: f.target } });
		const saved = f.nextDiagnostics(f.target);
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.target, version: 9 },
			contentChanges: [{ text: widget }],
		});
		await saved;
		apply((await f.rename('x-widget'))!, [
			[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
			[f.target, 9, widget, widget.replace('x-\\u0077idget', 'x-new')],
		]);
		await f.shutdown();
	});
	test(
		`stdio ${backend} discovers open imports, replays them on restart and restores disk on close`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend);
			const change = (text: string, version: number) =>
				f.client.sendNotification('textDocument/didChange', {
					textDocument: { uri: f.uri, version },
					contentChanges: [{ text }],
				});
			const without = app.replace(
				'import "./nested/widget";',
				' '.repeat('import "./nested/widget";'.length),
			);
			await change(without, 8);
			apply((await f.rename('x-widget'))!, [
				[f.uri, 8, without, without.replaceAll('x-widget', 'x-new')],
			]);
			await f.open(f.target, unsaved);
			await change(app, 9);
			const check = async () =>
				apply((await f.rename('x-widget'))!, [
					[f.uri, 9, app, app.replaceAll('x-widget', 'x-new')],
					[f.target, 7, unsaved, unsaved.replace('x-\\u0077idget', 'x-new')],
				]);
			await check();
			await f.client.sendNotification('workspace/didChangeConfiguration', {
				settings: { compilerBackend: backend === 'automatic' ? 'typescript6' : 'automatic' },
			});
			await check();
			await f.client.sendNotification('textDocument/didClose', { textDocument: { uri: f.target } });
			apply((await f.rename('x-widget'))!, [
				[f.uri, 9, app, app.replaceAll('x-widget', 'x-new')],
				[f.target, null, widget, widget.replace('x-\\u0077idget', 'x-new')],
			]);
			await f.shutdown();
		},
	);
	test(
		`stdio ${backend} follows an open source through a linked project input`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend, false, 'alias');
			await f.open(f.target, unsaved);
			const linked = app.replace('"./nested/widget"', '"./linked"       ');
			apply((await f.rename('x-__0_'))!, [
				[f.uri, 7, linked, linked.replaceAll('x-__0_', 'x-new')],
				[f.target, 7, unsaved, unsaved.replaceAll('x-__0_', 'x-new')],
			]);
			await f.shutdown();
		},
	);
	test.for([true, false])(
		`stdio ${backend} switches the import of an open buffer to its symlink (nested config: %s)`,
		{ timeout: 30000 },
		async (nested, t) => {
			const f = await fixture(t, backend, false, 'switch', nested);
			await f.open(f.target, unsaved);
			const linked = app.replace('"./nested/widget"', '"./linked"       ');
			for (const [text, version] of [
				[app, 7],
				[linked, 8],
				[app, 9],
			] as const) {
				if (version > 7) {
					await f.client.sendNotification('textDocument/didChange', {
						textDocument: { uri: f.uri, version },
						contentChanges: [{ text }],
					});
				}
				const edit = await f.rename('x-__0_');
				assert.ok(edit);
				apply(edit, [
					[f.uri, version, text, text.replaceAll('x-__0_', 'x-new')],
					[f.target, 7, unsaved, unsaved.replaceAll('x-__0_', 'x-new')],
				]);
			}
			await f.shutdown();
		},
	);
	test(
		`stdio ${backend} republishes current unsaved content under a nearer config without typing`,
		{ timeout: 15000 },
		async (t) => {
			const f = await fixture(t, backend);
			const config = path.join(f.root, 'nested/tsconfig.json');
			rmSync(config);
			await f.open(f.target, widget + '\nhtml`<x-missing></x-missing>`;');
			const ready = f.nextDiagnostics(f.target);
			writeFileSync(
				config,
				JSON.stringify({
					compilerOptions: { plugins: [{ name: '@litlupe/ts-plugin', strict: true }] },
				}),
			);
			const result = await ready;
			assert.equal(result.version, 7);
			assert.ok(
				result.diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')),
				JSON.stringify(result),
			);
			await f.shutdown();
		},
	);
	test(
		`stdio ${backend} reassigns an unsaved file on the first request after a config change`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, backend);
			const config = path.join(f.root, 'nested/tsconfig.json');
			const text = unsaved + '\nhtml`<x-widget></x-widget>`;';
			await f.open(f.target, text);
			const rename = () =>
				f.client.sendRequest<WorkspaceEdit | null>('textDocument/rename', {
					textDocument: { uri: f.target },
					position: { line: 3, character: 7 },
					newName: 'x-new',
				});
			const expected: [string, number, string, string] = [
				f.target,
				7,
				text,
				text.replace('x-\\u0077idget', 'x-new').replaceAll('x-widget', 'x-new'),
			];
			apply((await rename())!, [expected]);
			rmSync(config);
			apply((await rename())!, [expected, [f.uri, 7, app, app.replaceAll('x-widget', 'x-new')]]);
			writeFileSync(config, '{}');
			apply((await rename())!, [expected]);
			await f.shutdown();
		},
	);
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

for (const notified of [false, true]) {
	test(
		`stdio resolves a newly created nested import (client notification: ${notified})`,
		{ timeout: 30000 },
		async (t) => {
			const f = await fixture(t, 'automatic', false, 'missing');
			writeFileSync(new URL(f.target), widget);
			if (notified) {
				await f.client.sendNotification('workspace/didChangeWatchedFiles', {
					changes: [{ uri: f.target, type: 1 }],
				});
				apply((await f.rename('x-widget'))!, [
					[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
					[f.target, null, widget, widget.replace('x-\\u0077idget', 'x-new')],
				]);
			}
			await f.open(f.target, unsaved);
			apply((await f.rename('x-widget'))!, [
				[f.uri, 7, app, app.replaceAll('x-widget', 'x-new')],
				[f.target, 7, unsaved, unsaved.replace('x-\\u0077idget', 'x-new')],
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
