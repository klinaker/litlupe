import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { test } from 'vitest';

import { TypeScript6Backend } from '../lib/typescript6-backend.js';

test('TypeScript 6 backend updates Overlays without requesting whole-project diagnostics', () => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-typescript6-backend-'));
	let host: TypeScript6Backend | undefined;
	try {
		// Use the real compiler, count requests for the full-project diagnostics pass that blocks LSP requests.
		const moduleDir = path.join(root, 'node_modules/typescript');
		mkdirSync(moduleDir, { recursive: true });
		writeFileSync(
			path.join(moduleDir, 'index.js'),
			`
const ts = require(${JSON.stringify(require.resolve('typescript'))});
module.exports = {
  ...ts,
  fullChecks: 0,
  synchronizations: 0,
  createWatchProgram(...args) {
    const watch = ts.createWatchProgram(...args);
    const original = watch.getProgram.bind(watch);
    watch.getProgram = () => { module.exports.synchronizations++; return original(); };
    return watch;
  },
  createSemanticDiagnosticsBuilderProgram(...args) {
    const builder = ts.createSemanticDiagnosticsBuilderProgram(...args);
    builder.getSemanticDiagnostics = () => { module.exports.fullChecks++; return []; };
    return builder;
  }
};
`,
		);
		const config = path.join(root, 'tsconfig.json');
		const file = path.join(root, 'app.ts');
		writeFileSync(config, JSON.stringify({ compilerOptions: { noEmit: true }, files: ['app.ts'] }));
		writeFileSync(file, 'export const value = 1;');
		const readText = (backend: TypeScript6Backend, filePath: string) =>
			backend.compiler.withOperation((operation) => {
				const source = operation.sourceFile(filePath);
				return source == null ? undefined : operation.fileInfo(source).text;
			});
		host = new TypeScript6Backend(config);
		assert.equal(
			host.withSnapshot(new Map(), () => readText(host!, file)),
			'export const value = 1;',
		);
		assert.equal(
			host.withSnapshot(new Map([[file, 'export const value = 2;']]), () => readText(host!, file)),
			'export const value = 2;',
		);
		const compiler = host.ts as unknown as { synchronizations: number };
		const before = compiler.synchronizations;
		host.withSnapshot(new Map([[file, 'export const value = 3;']]), () => {
			const program = host!.getProgram();
			for (let index = 0; index < 100; index++) {
				assert.equal(host!.getProgram(), program);
			}
			assert.equal(readText(host!, file), 'export const value = 3;');
		});
		assert.equal(compiler.synchronizations - before, 1);
		assert.equal(
			host.withSnapshot(new Map([[file, null]]), () => readText(host!, file)),
			'export const value = 1;',
		);
		assert.equal(
			(host.ts as unknown as { fullChecks: number }).fullChecks,
			0,
			'Unwanted whole-project type-check',
		);
	} finally {
		host?.dispose();
		rmSync(root, { recursive: true, force: true });
	}
});

test('watch callbacks always reach TypeScript, but only presence/content changes notify the scheduler', () => {
	const file = '/missing/typescript/lib/package.json';
	let exists = false;
	let contents: string | undefined;
	let callback: import('typescript').FileWatcherCallback | undefined;
	let forwarded = 0;
	let changes = 0;
	const module = {
		...ts,
		sys: {
			...ts.sys,
			fileExists: () => exists,
			readFile: () => contents,
			watchFile: (_file: string, notify: import('typescript').FileWatcherCallback) => {
				callback = notify;
				return { close() {} };
			},
		},
		createWatchProgram: ((
			host: import('typescript').WatchCompilerHostOfConfigFile<
				import('typescript').SemanticDiagnosticsBuilderProgram
			>,
		) => {
			host.watchFile!(file, () => forwarded++);
			return { close() {} };
		}) as typeof ts.createWatchProgram,
	};
	const backend = new TypeScript6Backend('/missing/tsconfig.json', () => changes++, module);
	try {
		callback!(file, ts.FileWatcherEventKind.Deleted);
		assert.equal(changes, 0, 'absent → absent startup callback');
		exists = true;
		contents = '{}';
		callback!(file, ts.FileWatcherEventKind.Created);
		assert.equal(changes, 1);
		callback!(file, ts.FileWatcherEventKind.Changed);
		assert.equal(changes, 1, 'unchanged content');
		contents = '{"name":"changed"}';
		callback!(file, ts.FileWatcherEventKind.Changed);
		assert.equal(changes, 2);
		exists = false;
		contents = undefined;
		callback!(file, ts.FileWatcherEventKind.Deleted);
		assert.equal(changes, 3);
		callback!(file, ts.FileWatcherEventKind.Deleted);
		assert.equal(changes, 3);
		assert.equal(forwarded, 6);
	} finally {
		backend.dispose();
	}
});

test('explicit changes refresh inherited TS6 membership before the polling callback', (t) => {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-ts6-config-'));
	const base = path.join(root, 'base.json');
	const config = path.join(root, 'tsconfig.json');
	const member = path.join(root, 'element.ts');
	writeFileSync(
		config,
		'{"extends":"./base.json","watchOptions":{"watchFile":"priorityPollingInterval"}}',
	);
	writeFileSync(base, '{"files":["app.ts","element.ts"]}');
	writeFileSync(path.join(root, 'app.ts'), '');
	writeFileSync(member, 'export class Element {}');
	const backend = new TypeScript6Backend(config);
	t.onTestFinished(() => {
		backend.dispose();
		rmSync(root, { recursive: true, force: true });
	});
	assert.ok(backend.inputs.includes(member));
	writeFileSync(base, '{"files":["app.ts"]}');
	backend.withSnapshot(new Map(), () => assert.ok(!backend.inputs.includes(member)), [
		{ uri: pathToFileURL(base).href, type: 2 },
	]);
});
