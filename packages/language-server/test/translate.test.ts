import type { LitDefinition, LitRenameLocation, SourceFileRange } from '@litlupe/analyzer';

import { makeConfig } from '@litlupe/analyzer';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';

import {
	rangeFromOffsets,
	renameWorkspaceEdit,
	translateCodeActions,
	translateDefinition,
	translateDiagnostics,
	translateRenameEdits,
} from '../lib/translate.js';

test('translation uses UTF-16 document offsets across CRLF and clamps positions', () => {
	const document = TextDocument.create(
		'file:///component.ts',
		'typescript',
		1,
		'😀\r\n<x-item>\r\n',
	);
	assert.equal(document.offsetAt({ line: 1, character: 2 }), 6);
	assert.equal(document.offsetAt({ line: 50, character: 20 }), document.getText().length);
	assert.deepEqual(rangeFromOffsets(document, 4, 12), {
		start: { line: 1, character: 0 },
		end: { line: 1, character: 8 },
	});
});

test('plain definition and rename targets resolve each file through its document', () => {
	const first = TextDocument.create('file:///first.ts', 'typescript', 7, 'unsaved\nFirst');
	const second = TextDocument.create('file:///second.ts', 'typescript', 0, '\r\nSecond');
	const documents = new Map([
		['/first.ts', first],
		['/second.ts', second],
	]);
	const targets = [
		{ fileName: '/first.ts', range: { start: 8, end: 13 } },
		{ fileName: '/second.ts', range: { start: 2, end: 8 } },
	];
	const definition = {
		fromRange: { start: 0, end: 1 },
		targets,
	} as LitDefinition;
	assert.deepEqual(
		translateDefinition(definition, (name) => documents.get(name)),
		[
			{
				uri: first.uri,
				range: {
					start: { line: 1, character: 0 },
					end: { line: 1, character: 5 },
				},
			},
			{
				uri: second.uri,
				range: {
					start: { line: 1, character: 0 },
					end: { line: 1, character: 6 },
				},
			},
		],
	);
	const resolved: string[] = [];
	const edits = translateRenameEdits(
		[...targets, { fileName: '/first.ts', range: { start: 0, end: 7 } }] as LitRenameLocation[],
		'Renamed',
		(name) => {
			resolved.push(name);
			return documents.get(name);
		},
	);
	assert.deepEqual(resolved, ['/first.ts', '/second.ts']);
	assert.deepEqual(
		edits[first.uri].map((edit) => edit.range.start.line),
		[1, 0],
	);
	assert.deepEqual(Object.keys(edits), [first.uri, second.uri]);
	assert.equal(edits[second.uri][0].newText, 'Renamed');
});

test('plain diagnostics are positioned with the open document text', () => {
	const document = TextDocument.create(
		'file:///component.ts',
		'typescript',
		2,
		'// overlay\n<x-item>',
	);
	const diagnostics = translateDiagnostics(
		[
			{
				fileName: '/component.ts',
				location: { start: 12, end: 18 } as SourceFileRange,
				message: 'Unknown element',
				severity: 'warning',
				source: 'no-unknown-tag-name',
			},
		],
		document,
		makeConfig({}),
	);
	assert.deepEqual(diagnostics[0].range, {
		start: { line: 1, character: 1 },
		end: { line: 1, character: 7 },
	});
});

test('code actions translate the analyzer edit in the current file', () => {
	const document = TextDocument.create(
		'file:///component.ts',
		'typescript',
		1,
		'html`<div .titel=${1}></div>`',
	);
	const actions = translateCodeActions(
		{
			fixes: [
				{
					name: 'rename-prop',
					message: "Change to 'title'",
					actions: [
						{
							fileName: '/component.ts',
							range: { start: 11, end: 16 } as SourceFileRange,
							newText: 'title',
						},
					],
				},
			],
			sources: new Map([
				['/component.ts', { text: document.getText(), version: document.version }],
			]),
		},
		[document],
		false,
	);
	assert.equal(actions.length, 1);
	assert.equal(actions[0].title, "Change to 'title'");
	assert.deepEqual(actions[0].edit?.changes?.[document.uri], [
		{
			range: { start: { line: 0, character: 11 }, end: { line: 0, character: 16 } },
			newText: 'title',
		},
	]);
});

test('rename preserves client URI spelling and rejects incomplete document sets', () => {
	const file = TextDocument.create('file:///repo/%61pp.ts', 'typescript', 1, 'x-tag');
	const edit = { fileName: '/repo/app.ts', range: { start: 0, end: 5 } } as LitRenameLocation;
	const changes = translateRenameEdits([edit], 'x-new', () => file);
	assert.deepEqual(Object.keys(changes), [file.uri]);
	assert.deepEqual(
		translateRenameEdits([edit, { ...edit, fileName: 'missing.ts' }], 'x-new', (name) =>
			name === edit.fileName ? file : undefined,
		),
		{},
	);
});
test('a missing or invalid destination discards the entire quick fix', () => {
	const opened = TextDocument.create('file:///repo/%61pp.ts', 'typescript', 7, 'example');
	const edit = {
		fileName: '/repo/app.ts',
		range: { start: 0, end: 0 } as SourceFileRange,
		newText: 'import',
	};
	const translate = (other: typeof edit) =>
		translateCodeActions(
			{
				fixes: [{ name: '', message: 'Add property', actions: [edit, other] }],
				sources: new Map([[edit.fileName, { text: opened.getText(), version: opened.version }]]),
			},
			[opened],
			false,
		);
	assert.deepEqual(translate({ ...edit, fileName: 'missing.ts' }), []);
	assert.deepEqual(translate({ ...edit, range: { start: 9, end: 9 } as SourceFileRange }), []);
	assert.deepEqual(Object.keys(translate({ ...edit, newText: 'member' })[0].edit!.changes!), [
		opened.uri,
	]);
});

test('rename rejects the whole plan on a late version, source or span mismatch', () => {
	const app = path.resolve('app.ts');
	const widget = path.resolve('widget.ts');
	const alias = pathToFileURL(widget).href.replace('widget.ts', '%77idget.ts');
	const origin = TextDocument.create(pathToFileURL(app).href, 'typescript', 3, 'x-tag');
	const target = (version: number, text: string) =>
		TextDocument.create(alias, 'typescript', version, text);
	const sources = new Map([
		[app, { text: 'x-tag', version: 3 }],
		[widget, { text: 'x-tag', version: 4 }],
	]);
	const locations = [...sources.keys()].map(
		(fileName) => ({ fileName, range: { start: 0, end: 5 } }) as LitRenameLocation,
	);
	const result = (doc: TextDocument) =>
		renameWorkspaceEdit({ locations, sources }, 'x-new', [origin, doc], false);
	assert.ok(result(target(4, 'x-tag'))?.changes?.[alias]);
	assert.equal(result(target(5, 'x-tag')), null);
	assert.equal(result(target(4, 'x-tag // unrelated')), null);
	locations[1].range.end++;
	assert.equal(result(target(4, 'x-tag')), null);
});

test('rename rejects disk edits hidden by an unsaved workspace alias', (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-alias-'));
	t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const fileName = path.join(root, 'widget.ts');
	const alias = path.join(root, 'linked.ts');
	writeFileSync(fileName, 'x-tag');
	symlinkSync(fileName, alias);
	const open = TextDocument.create(pathToFileURL(alias).href, 'typescript', 4, '// moved\nx-tag');
	const locations = [{ fileName, range: { start: 0, end: 5 } } as LitRenameLocation];
	const sources = new Map([[fileName, { text: 'x-tag', version: null }]]);
	const plan = { locations, sources };
	assert.ok(renameWorkspaceEdit(plan, 'x-new', [], true));
	assert.equal(renameWorkspaceEdit(plan, 'x-new', [open], true), null);
	const duplicate = {
		locations: [...locations, { ...locations[0], fileName: alias }],
		sources: new Map(sources).set(alias, sources.get(fileName)!),
	};
	assert.equal(renameWorkspaceEdit(duplicate, 'x-new', [], true), null);
	writeFileSync(fileName, 'x-tag // changed');
	assert.equal(renameWorkspaceEdit(plan, 'x-new', [], true), null);
});

test('quick fixes validate each alternative against the latest versions, aliases and disk', (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-fix-'));
	t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const app = path.join(root, 'app.ts');
	const widget = path.join(root, 'widget.ts');
	const alias = path.join(root, 'linked.ts');
	writeFileSync(widget, 'class Widget {}');
	symlinkSync(widget, alias);
	const origin = TextDocument.create(pathToFileURL(app).href, 'typescript', 3, 'x-tag');
	const target = (version: number, text = 'class Widget {}') =>
		TextDocument.create(pathToFileURL(widget).href, 'typescript', version, text);
	const insert = (fileName: string) => ({
		fileName,
		range: { start: 0, end: 0 } as SourceFileRange,
		newText: '// inserted\n',
	});
	const plan = {
		sources: new Map<string, { text: string; version: number | null }>([
			[app, { text: origin.getText(), version: 3 }],
			[alias, { text: target(4).getText(), version: 4 }],
		]),
		fixes: [
			{ name: 'local', message: 'Local', actions: [insert(app)] },
			{ name: 'both', message: 'Both', actions: [insert(app), insert(alias)] },
		],
	};
	for (const versioned of [true, false]) {
		const titles = (...peers: TextDocument[]) =>
			translateCodeActions(plan, [origin, ...peers], versioned).map((a) => a.title);
		assert.deepEqual(titles(target(4)), ['Local', 'Both']);
		assert.deepEqual(titles(target(5)), ['Local']);
		assert.deepEqual(titles(target(4, '// changed')), ['Local']);
		assert.deepEqual(titles(), ['Local']);
		assert.deepEqual(
			titles(
				target(4),
				TextDocument.create(pathToFileURL(alias).href, 'typescript', 4, target(4).getText()),
			),
			['Local'],
		);
	}
	plan.sources.get(alias)!.version = null;
	const actions = (...peers: TextDocument[]) =>
		translateCodeActions(plan, [origin, ...peers], true);
	assert.equal(actions().length, 2);
	assert.equal(actions(target(4)).length, 1);
	writeFileSync(widget, '// changed');
	assert.equal(actions().length, 1);
});
