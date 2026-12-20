import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

import type { LitCompiler } from '@litlupe/analyzer';
import type { ChildProcess } from 'node:child_process';
import type * as Sync from 'typescript-7.1/sync' with { 'resolution-mode': 'import' };
import type { TestContext } from 'vitest';

import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
	accessSync,
	constants,
	mkdirSync,
	mkdtempSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, vi } from 'vitest';

import type { Operation, WorkerEvent } from '../lib/worker-protocol.js';

import { AnalysisEngine } from '../lib/analysis-engine.js';
import {
	CompilerBackendFailure,
	CompilerConfigRejected,
	analyzerConfig,
	compilerBackendSetting,
} from '../lib/compiler-backend.js';
import { ProjectCompilerBackend } from '../lib/project-compiler-backend.js';
import { readPartial } from '../lib/project-config.js';
import { ProjectScheduler } from '../lib/project-scheduler.js';
import { translateCodeActions } from '../lib/translate.js';
import { TypeScript71Backend, typescript71Executable } from '../lib/typescript71-backend.js';

function project(t: TestContext, compilerOptions: Record<string, unknown> = {}) {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-compiler71-'));
	t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const config = path.join(root, 'tsconfig.json');
	writeFileSync(
		config,
		JSON.stringify({
			compilerOptions: { target: 'es2022', noEmit: true, ...compilerOptions },
			include: ['*.ts'],
		}),
	);
	const file = path.join(root, 'app.ts');
	writeFileSync(file, 'export const disk = 1;');
	return { root, config, file };
}

function text(compiler: LitCompiler, file: string) {
	return compiler.withOperation((operation) => {
		const source = operation.sourceFile(file);
		return source == null ? undefined : operation.fileInfo(source).text;
	});
}

test('Compiler backend selection and analyzer config stripping apply to both LSP configuration sources', () => {
	assert.equal(compilerBackendSetting({}), 'automatic');
	for (const value of [
		{ compilerBackend: 'typescript6', strict: true },
		{ litlupe: { compilerBackend: 'typescript6', strict: true } },
	]) {
		const config = readPartial(value);
		assert.equal(compilerBackendSetting(config), 'typescript6');
		assert.deepEqual(analyzerConfig(config), { strict: true });
	}
	assert.equal(compilerBackendSetting(readPartial({ compilerBackend: 'unknown' })), 'automatic');
});

test('Automatic analyzes without constructing a TypeScript 6 watch program', (t) => {
	const p = project(t);
	const moduleDir = path.join(p.root, 'node_modules/typescript');
	mkdirSync(moduleDir, { recursive: true });
	writeFileSync(
		path.join(moduleDir, 'index.js'),
		`
module.exports = {
	...require(${JSON.stringify(require.resolve('typescript'))}),
	createWatchProgram() { throw new Error("Unexpected TypeScript 6 watch program"); }
};
`,
	);
	const engine = new AnalysisEngine(
		p.config,
		() => assert.fail('Unexpected TypeScript 6 watcher'),
		'automatic',
		(reason) => assert.fail(reason),
	);
	t.onTestFinished(() => engine.dispose());
	const uri = pathToFileURL(p.file).href;
	const diagnostics = engine.run(
		'diagnostics',
		{ uri },
		[
			{
				uri,
				version: 1,
				languageId: 'typescript',
				text: 'html`<div .litinvalidproperty=${true}></div>`;',
			},
		],
		{ strict: true, logging: 'off' },
		() => false,
	);
	assert.ok(
		Array.isArray(diagnostics) && diagnostics.some((d) => d.message.includes('litinvalidproperty')),
	);
});

test('TypeScript 7.1 compiler operations work across Overlay batches', (t) => {
	const p = project(t);
	const peer = path.join(p.root, 'peer.ts');
	writeFileSync(peer, 'export const peer = 1;');
	const backend = new ProjectCompilerBackend(
		p.config,
		'automatic',
		() => {},
		(reason) => assert.fail(reason),
	);
	t.onTestFinished(() => backend.dispose());
	const first = new Map([
		[p.file, 'export const first = 2;'],
		[peer, 'export const peer = 3;'],
	]);
	backend.withSnapshot(first, () => {
		assert.equal(text(backend.compiler, p.file), first.get(p.file));
		assert.equal(text(backend.compiler, peer), first.get(peer));
	});
	backend.withSnapshot(
		new Map([
			[p.file, 'export const next = 4;'],
			[peer, null],
		]),
		() => {
			assert.equal(text(backend.compiler, p.file), 'export const next = 4;');
			assert.equal(text(backend.compiler, peer), 'export const peer = 1;');
		},
	);
	writeFileSync(peer, 'export const peer = 5;');
	backend.withSnapshot(
		new Map(),
		() => assert.equal(text(backend.compiler, peer), 'export const peer = 5;'),
		[{ uri: pathToFileURL(peer).href, type: 2 }],
	);
});

test('TypeScript 7.1 refreshes an open consumer after a peer property type changes', (t) => {
	const p = project(t, { strict: true });
	const peer = path.join(p.root, 'peer.ts');
	const definition = (type: string) =>
		`export class Peer extends HTMLElement { value!: ${type}; } customElements.define('x-peer', Peer);`;
	writeFileSync(peer, definition('string'));
	const engine = new AnalysisEngine(
		p.config,
		() => {},
		'automatic',
		(reason) => assert.fail(reason),
	);
	t.onTestFinished(() => engine.dispose());
	const uri = pathToFileURL(p.file).href;
	const peerUri = pathToFileURL(peer).href;
	const documents = [
		{
			uri,
			version: 1,
			languageId: 'typescript',
			text: `import './peer'; html\`<x-peer .value=\${'hello'}></x-peer>\`;`,
		},
	];
	const config = { strict: true, logging: 'off' as const };
	const diagnostics = (changes?: { uri: string; type: 1 | 2 | 3 }[]) =>
		engine.run('diagnostics', { uri }, documents, config, () => false, changes) as {
			source?: string;
		}[];
	assert.deepEqual(diagnostics(), []);
	writeFileSync(peer, definition('number'));
	assert.ok(
		diagnostics([{ uri: peerUri, type: 2 }]).some((d) =>
			d.source?.includes('no-incompatible-type-binding'),
		),
	);
	// An unchanged consumer still refreshes when the peer has an unsaved Overlay.
	documents.push({
		uri: peerUri,
		version: 1,
		languageId: 'typescript',
		text: definition('string'),
	});
	// Cancellation must retain the changed path even when the next Work has identical Overlays.
	assert.throws(() => engine.run('diagnostics', { uri }, documents, config, () => true));
	assert.deepEqual(diagnostics(), []);
	documents.pop();
	assert.ok(diagnostics().some((d) => d.source?.includes('no-incompatible-type-binding')));
});

test('TypeScript 7.1 invalidates inherited metadata, config resolution and changed imports', (t) => {
	const p = project(t, {
		strict: true,
		module: 'esnext',
		moduleResolution: 'bundler',
		paths: { '@base': ['./base-one.ts'] },
	});
	const base = path.join(p.root, 'base-one.ts');
	const definition = (type: string) => `export class Base extends HTMLElement { value!: ${type}; }`;
	writeFileSync(base, definition('string'));
	writeFileSync(path.join(p.root, 'base-two.ts'), definition('string'));
	writeFileSync(
		path.join(p.root, 'peer.ts'),
		`import { Base } from '@base'; class Peer extends Base {} customElements.define('x-peer', Peer);`,
	);
	const engine = new AnalysisEngine(
		p.config,
		() => {},
		'automatic',
		(reason) => assert.fail(reason),
	);
	t.onTestFinished(() => engine.dispose());
	const uri = pathToFileURL(p.file).href;
	const documents = [
		{
			uri,
			version: 1,
			languageId: 'typescript',
			text: `import './peer'; html\`<x-peer .value=\${'hello'}></x-peer>\`;`,
		},
	];
	const diagnostics = (changes?: { uri: string; type: 1 | 2 | 3 }[]) =>
		engine.run(
			'diagnostics',
			{ uri },
			documents,
			{ strict: true, logging: 'off' },
			() => false,
			changes,
		) as { source?: string }[];
	assert.deepEqual(diagnostics(), []);
	writeFileSync(base, definition('number'));
	assert.ok(
		diagnostics([{ uri: pathToFileURL(base).href, type: 2 }]).some((d) =>
			d.source?.includes('no-incompatible-type-binding'),
		),
	);
	writeFileSync(
		p.config,
		JSON.stringify({
			compilerOptions: {
				target: 'es2022',
				strict: true,
				noEmit: true,
				module: 'esnext',
				moduleResolution: 'bundler',
				paths: { '@base': ['./base-two.ts'] },
			},
			include: ['*.ts'],
		}),
	);
	assert.deepEqual(diagnostics([{ uri: pathToFileURL(p.config).href, type: 2 }]), []);
	documents[0].text = documents[0].text.replace("import './peer';", '');
	documents[0].version++;
	assert.ok(diagnostics().some((d) => d.source?.includes('no-missing-import')));
});

test('watched-file create/change/delete updates the next TypeScript 7.1 Snapshot, preserving an open Overlay', (t) => {
	const p = project(t);
	const backend = new TypeScript71Backend(p.config);
	t.onTestFinished(() => backend.dispose());
	const file = path.join(p.root, 'created.ts');
	const uri = pathToFileURL(file).href;
	backend.withSnapshot(new Map(), () => assert.equal(text(backend.compiler, file), undefined));
	writeFileSync(file, 'export const created = 1;');
	backend.withSnapshot(
		new Map(),
		() => assert.equal(text(backend.compiler, file), 'export const created = 1;'),
		[{ uri, type: 1 }],
	);
	writeFileSync(file, 'export const changed = 2;');
	backend.withSnapshot(
		new Map(),
		() => assert.equal(text(backend.compiler, file), 'export const changed = 2;'),
		[{ uri, type: 2 }],
	);
	unlinkSync(file);
	backend.withSnapshot(new Map(), () => assert.equal(text(backend.compiler, file), undefined), [
		{ uri, type: 3 },
	]);
	const appUri = pathToFileURL(p.file).href;
	backend.withSnapshot(new Map([[p.file, 'export const unsaved = 3;']]), () => {});
	writeFileSync(p.file, 'export const disk = 4;');
	backend.withSnapshot(
		new Map(),
		() => assert.equal(text(backend.compiler, p.file), 'export const unsaved = 3;'),
		[{ uri: appUri, type: 2 }],
	);
	backend.withSnapshot(new Map([[p.file, null]]), () =>
		assert.equal(text(backend.compiler, p.file), 'export const disk = 4;'),
	);
});

test('Snapshots expire between Work items and API disposal waits for a compiler operation', (t) => {
	const p = project(t);
	const { API } = require('typescript-7.1/sync') as typeof Sync;
	let closes = 0;
	const snapshots: Sync.Snapshot[] = [];
	const backend = new TypeScript71Backend(p.config, undefined, (options) => {
		const api = new API(options);
		return new Proxy(api, {
			get(target, key) {
				if (key === 'close') {
					return () => {
						closes++;
						target.close();
					};
				}
				if (key === 'createSnapshot') {
					return (params: Sync.CreateSnapshotParams) => {
						const snapshot = target.createSnapshot(params);
						snapshots.push(snapshot);
						return snapshot;
					};
				}
				return Reflect.get(target, key, target);
			},
		});
	});
	t.onTestFinished(() => backend.dispose());
	backend.withSnapshot(new Map(), () => assert.equal(snapshots[0].isDisposed(), true));
	backend.compiler.withOperation((operation) => {
		assert.throws(() => backend.withSnapshot(new Map(), () => {}), /during an operation/);
		backend.dispose();
		assert.equal(closes, 0);
		assert.ok(operation.sourceFile(p.file));
	});
	assert.equal(closes, 1);
	backend.dispose();
	assert.equal(closes, 1);
	assert.throws(() => text(backend.compiler, p.file), /disposed/);
});

test('TypeScript 6 selection never starts TypeScript 7.1; a startup failure falls back once', (t) => {
	const p = project(t);
	const reasons: string[] = [];
	const startFailure = () => {
		throw new Error('spawn tsc EACCES');
	};
	const selected = new ProjectCompilerBackend(
		p.config,
		'typescript6',
		() => {},
		() => assert.fail(),
		undefined,
		startFailure,
	);
	t.onTestFinished(() => selected.dispose());
	assert.equal(selected.kind, 'typescript6');
	const fallback = new ProjectCompilerBackend(
		p.config,
		'automatic',
		() => {},
		(reason) => reasons.push(reason),
		undefined,
		startFailure,
	);
	t.onTestFinished(() => fallback.dispose());
	assert.equal(fallback.kind, 'typescript6');
	for (let index = 0; index < 2; index++) {
		fallback.withSnapshot(new Map(), () => assert.ok(text(fallback.compiler, p.file)));
	}
	assert.deepEqual(reasons, ['TypeScript 7.1 failed to start: spawn tsc EACCES.']);
});

test('idle Project shutdown closes the TypeScript 7.1 API through its TransportFactory', (t) => {
	const p = project(t);
	const { API } = require('typescript-7.1/sync') as typeof Sync;
	let closes = 0;
	const backend = new TypeScript71Backend(p.config, undefined, (options) => {
		const api = new API(options);
		return new Proxy(api, {
			get(target, key) {
				return key === 'close'
					? () => {
							closes++;
							target.close();
						}
					: Reflect.get(target, key, target);
			},
		});
	});
	t.onTestFinished(() => backend.dispose());
	vi.useFakeTimers();
	t.onTestFinished(() => {
		vi.useRealTimers();
	});
	let receive!: (event: WorkerEvent) => void;
	let idle = false;
	const scheduler = new ProjectScheduler(
		(callback) => {
			receive = callback;
			return { post: () => {}, dispose: () => backend.dispose() };
		},
		{
			diagnostics: () => {},
			log: () => {},
			error: (error) => assert.fail(error),
			idle: () => {
				idle = true;
			},
		},
	);
	t.onTestFinished(() => scheduler.dispose());
	const uri = pathToFileURL(p.file).href;
	scheduler.update({ uri, version: 1, languageId: 'typescript', text: '' });
	receive({ type: 'ready' });
	scheduler.close(uri);
	vi.advanceTimersByTime(59_999);
	assert.equal(closes, 0);
	vi.advanceTimersByTime(1);
	assert.equal(idle, true);
	assert.equal(closes, 1);
});

for (const [option, value] of [
	['baseUrl', '.'],
	['moduleResolution', 'node10'],
	['target', 'es5'],
] as const) {
	test(`TypeScript 7.1 rejects ${option} and automatic falls back once`, (t) => {
		const p = project(t, { [option]: value });
		assert.throws(
			() => new TypeScript71Backend(p.config),
			(error) => error instanceof CompilerConfigRejected && error.message.includes(option),
		);
		const reasons: string[] = [];
		const backend = new ProjectCompilerBackend(
			p.config,
			'automatic',
			() => {},
			(reason) => reasons.push(reason),
		);
		t.onTestFinished(() => backend.dispose());
		assert.equal(backend.kind, 'typescript6');
		backend.withSnapshot(new Map(), () => assert.ok(text(backend.compiler, p.file)));
		assert.equal(reasons.length, 1);
		assert.match(reasons[0], new RegExp(option));
	});
}

test('a later config rejection switches the Project to TypeScript 6', (t) => {
	const p = project(t);
	const reasons: string[] = [];
	const backend = new ProjectCompilerBackend(
		p.config,
		'automatic',
		() => {},
		(reason) => reasons.push(reason),
	);
	t.onTestFinished(() => backend.dispose());
	writeFileSync(
		p.config,
		JSON.stringify({ compilerOptions: { target: 'es5' }, include: ['*.ts'] }),
	);
	backend.withSnapshot(new Map(), () => assert.ok(text(backend.compiler, p.file)), [
		{ uri: pathToFileURL(p.config).href, type: 2 },
	]);
	assert.equal(backend.kind, 'typescript6');
	assert.equal(reasons.length, 1);
	assert.match(reasons[0], /target/);
});

test('the bundled TypeScript 7.1 compiler is executable', () => {
	accessSync(typescript71Executable(), constants.X_OK);
});

test('an analyzer exception inside a TypeScript 7.1 compiler operation retains its attribution', (t) => {
	const p = project(t);
	const backend = new TypeScript71Backend(p.config);
	t.onTestFinished(() => backend.dispose());
	const error = new Error('analyzer exception');
	backend.withSnapshot(new Map(), () => {
		assert.throws(
			() =>
				backend.compiler.withOperation(() => {
					throw error;
				}),
			(value) => value === error,
		);
		assert.equal(text(backend.compiler, p.file), 'export const disk = 1;');
	});
});

for (const setting of ['automatic', 'typescript6'] as const) {
	test(`${setting} ignores open files outside the program and still analyzes project files`, (t) => {
		const p = project(t);
		const worker = path.join(p.root, 'workers', 'entry.ts');
		mkdirSync(path.dirname(worker));
		const text = 'html`<div .litinvalidproperty=${true}></div>`;';
		writeFileSync(worker, 'export {};');
		const engine = new AnalysisEngine(
			p.config,
			() => {},
			setting,
			(reason) => assert.fail(reason),
		);
		t.onTestFinished(() => engine.dispose());
		const documents = [worker, p.file].map((file) => ({
			uri: pathToFileURL(file).href,
			version: 1,
			languageId: 'typescript',
			text,
		}));
		const run = (operation: Operation, params: unknown) =>
			engine.run(operation, params, documents, { strict: true }, () => false);
		const { uri } = documents[0];
		const position = { line: 0, character: text.indexOf('div') };
		const at = { textDocument: { uri }, position };
		assert.deepEqual(run('diagnostics', { uri }), []);
		assert.equal(run('hover', at), null);
		assert.equal(run('definition', at), null);
		assert.equal(run('rename', { ...at, newName: 'x-new' }), null);
		assert.deepEqual(run('completion', at), { isIncomplete: false, items: [] });
		const item = { label: 'title', data: { uri, position, name: 'title' } };
		assert.deepEqual(run('resolve', item), item);
		const plan = run('codeAction', { ...at, range: { start: position, end: position } });
		assert.equal(plan, null);
		assert.deepEqual(translateCodeActions(plan, [], false), []);

		const expectDiagnostic = (uri: string) => {
			const diagnostics = run('diagnostics', { uri });
			assert.ok(
				Array.isArray(diagnostics) &&
					diagnostics.some((d) => d.message.includes('litinvalidproperty')),
			);
		};
		const app = documents[1];
		expectDiagnostic(app.uri);
		app.text = "import './workers/entry.js';";
		app.version++;
		expectDiagnostic(uri);
	});

	test(`cooperative cancellation on ${setting} uses the worker's cancellation exception and recovers`, (t) => {
		const p = project(t);
		const engine = new AnalysisEngine(
			p.config,
			() => {},
			setting,
			(reason) => assert.fail(reason),
		);
		t.onTestFinished(() => engine.dispose());
		const uri = pathToFileURL(p.file).href;
		const documents = [
			{
				uri,
				version: 1,
				languageId: 'typescript',
				text: 'html`<div .litinvalidproperty=${true}></div>`;',
			},
		];
		const { OperationCanceledException } = require('typescript') as typeof import('typescript');
		let checks = 0;
		assert.throws(
			() =>
				engine.run(
					'diagnostics',
					{ uri },
					documents,
					{ strict: true, logging: 'off' },
					() => ++checks > 1,
				),
			(error) => error instanceof OperationCanceledException,
		);
		const diagnostics = engine.run(
			'diagnostics',
			{ uri },
			documents,
			{ strict: true, logging: 'off' },
			() => false,
		);
		assert.ok(
			Array.isArray(diagnostics) &&
				diagnostics.some((d) => d.message.includes('litinvalidproperty')),
		);
	});
}

/** The spawned `tsc --api` channel behind a backend (pinned TypeScript 7.1 internals). */
function nativeChannel(backend: TypeScript71Backend): { child: ChildProcess; close(): void } {
	return (
		backend as unknown as { api: { client: { channel: { child: ChildProcess; close(): void } } } }
	).api.client.channel;
}

test(
	'a TypeScript 7.1 process that exited never reaches the next process through reused pipe descriptors',
	{ timeout: 20_000 },
	async (t) => {
		const p = project(t);
		const failures: string[] = [];
		const exited = new TypeScript71Backend(p.config, (reason) => failures.push(reason));
		t.onTestFinished(() => exited.dispose());
		exited.withSnapshot(new Map(), () =>
			assert.equal(text(exited.compiler, p.file), 'export const disk = 1;'),
		);
		const { child } = nativeChannel(exited);
		const exit = once(child, 'exit');
		child.kill('SIGKILL');
		await exit;
		// Reported while idle, before any request touches the pipes.
		assert.equal(failures.length, 1);
		assert.equal(failures[0], 'TypeScript 7.1 process exited (signal SIGKILL)');
		// Node has now closed the exited process's pipes; a new process takes the lowest free descriptors.
		const next = new TypeScript71Backend(p.config);
		t.onTestFinished(() => next.dispose());
		next.withSnapshot(new Map(), () =>
			assert.equal(text(next.compiler, p.file), 'export const disk = 1;'),
		);
		assert.throws(
			() => exited.withSnapshot(new Map([[p.file, 'export const stale = 1;']]), () => {}),
			(error) => error instanceof CompilerBackendFailure && /exited/.test(error.message),
		);
		assert.throws(
			() => text(exited.compiler, p.file),
			(error) => error instanceof CompilerBackendFailure,
		);
		exited.dispose();
		assert.equal(failures.length, 1);
		next.withSnapshot(new Map([[p.file, 'export const next = 2;']]), () =>
			assert.equal(text(next.compiler, p.file), 'export const next = 2;'),
		);
	},
);

test(
	'a transport error inside withOperation marks the backend failed even when the caller swallows it',
	{ timeout: 20_000 },
	(t) => {
		const p = project(t);
		const peer = path.join(p.root, 'peer.ts');
		writeFileSync(peer, 'export const peer = 1;');
		const failures: string[] = [];
		const backend = new TypeScript71Backend(p.config, (reason) => failures.push(reason));
		t.onTestFinished(() => backend.dispose());
		const channel = nativeChannel(backend);
		backend.withSnapshot(new Map(), () => {
			// Analyzer catches and swallows the failure inside withSnapshot.
			assert.throws(
				() =>
					backend.compiler.withOperation((operation) => {
						channel.close();
						return operation.sourceFile(peer);
					}),
				(error) => error instanceof CompilerBackendFailure,
			);
			assert.equal(failures.length, 1);
			assert.match(failures[0], /closed/i);
			assert.throws(
				() => text(backend.compiler, p.file),
				(error) => error instanceof CompilerBackendFailure,
			);
		});
		assert.throws(
			() => backend.withSnapshot(new Map(), () => {}),
			(error) => error instanceof CompilerBackendFailure,
		);
		assert.equal(failures.length, 1);
	},
);

for (const setting of ['automatic', 'typescript6'] as const) {
	test(`incremental overlays survive cancellation and are removed by replacement on ${setting}`, (t) => {
		const p = project(t, { strict: true });
		const peer = path.join(p.root, 'peer.ts');
		const define = (type: string) =>
			`class Peer extends HTMLElement { value!: ${type}; } customElements.define('x-peer',Peer);`;
		writeFileSync(peer, define('number'));
		const reasons: string[] = [];
		const engine = new AnalysisEngine(
			p.config,
			() => {},
			setting,
			(reason) => reasons.push(reason),
		);
		t.onTestFinished(() => engine.dispose());
		const uri = pathToFileURL(p.file).href;
		const app = {
			uri,
			languageId: 'typescript',
			version: 1,
			text: "import './peer'; html`<div .keepme=${true}></div><x-peer .value=${'hello'}></x-peer>`;",
		};
		const widget = { ...app, uri: pathToFileURL(peer).href, text: define('number') };
		const run = (
			docs: (typeof app)[],
			incremental: boolean,
			cancel = false,
			changes: { uri: string; type: 2 }[] = [],
		) =>
			engine.run(
				'diagnostics',
				{ uri },
				docs,
				{ strict: true, logging: 'off' },
				() => cancel,
				changes,
				incremental,
			) as { source?: string; message: string }[];
		const mismatch = (docs: (typeof app)[]) =>
			run(docs, false).some((d) => d.source?.includes('no-incompatible-type-binding'));
		assert.ok(mismatch([app, widget]));
		assert.throws(() => run([{ ...widget, text: define('string'), version: 2 }], true, true));
		const retained = run([], true);
		assert.ok(retained.some((d) => d.message.includes('keepme')));
		assert.ok(!retained.some((d) => d.source?.includes('no-incompatible-type-binding')));
		assert.ok(mismatch([app]));
		assert.deepEqual(reasons, []);
		if (setting === 'automatic') {
			assert.equal(engine.backendKind, 'typescript71');
			assert.equal(mismatch([app, { ...widget, text: define('string'), version: 3 }]), false);
			writeFileSync(
				p.config,
				JSON.stringify({ compilerOptions: { target: 'es5', strict: true }, include: ['*.ts'] }),
			);
			const fallback = run([], true, false, [{ uri: pathToFileURL(p.config).href, type: 2 }]);
			assert.equal(engine.backendKind, 'typescript6');
			assert.match(reasons[0], /target/);
			assert.ok(fallback.some((d) => d.message.includes('keepme')));
			assert.ok(!fallback.some((d) => d.source?.includes('no-incompatible-type-binding')));
		}
	});
}
