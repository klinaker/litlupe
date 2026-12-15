import type { TestContext } from 'vitest';
import type { InitializeResult, RegistrationParams } from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} from 'vscode-jsonrpc/node';
import { createConnection } from 'vscode-languageserver/node';

import type { CompilerBackendSetting } from '../lib/compiler-backend.js';
import type { Work, WorkerEvent } from '../lib/worker-protocol.js';

import { startLitLanguageServer, WATCHED_FILES_GLOB } from '../lib/server.js';

async function fixture(t: TestContext, dynamic: boolean, fallback?: string) {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-server-backends-'));
	const clientToServer = new PassThrough(),
		serverToClient = new PassThrough();
	const server = createConnection(
		new StreamMessageReader(clientToServer),
		new StreamMessageWriter(serverToClient),
	);
	const client = createMessageConnection(
		new StreamMessageReader(serverToClient),
		new StreamMessageWriter(clientToServer),
	);
	const workers: Array<{
		config: string;
		backend: CompilerBackendSetting;
		jobs: Work[];
		disposed: boolean;
		receive: (event: WorkerEvent) => void;
	}> = [];
	const fallbacks: Array<{ configFile: string; reason: string }> = [];
	const registrations: RegistrationParams[] = [];
	startLitLanguageServer(server, (config) => (receive, _failed, backend) => {
		const worker = { config, backend, jobs: [] as Work[], disposed: false, receive };
		workers.push(worker);
		queueMicrotask(() => {
			if (fallback && backend === 'automatic') {
				receive({ type: 'fallback', reason: fallback });
			}
			receive({ type: 'ready' });
		});
		return {
			post(work) {
				worker.jobs.push(work);
				queueMicrotask(() =>
					receive({
						type: 'result',
						id: work.id,
						revision: work.revision,
						result: [],
						cancelled: false,
					}),
				);
			},
			dispose() {
				worker.disposed = true;
			},
		};
	});
	client.onNotification('litlupe/compilerBackendFallback', (value) => fallbacks.push(value));
	client.onRequest('client/registerCapability', (value: RegistrationParams) => {
		registrations.push(value);
		return null;
	});
	client.onRequest('workspace/configuration', () => [{ compilerBackend: 'typescript6' }]);
	client.listen();
	t.onTestFinished(async () => {
		await client.sendRequest('shutdown');
		client.dispose();
		server.dispose();
		clientToServer.destroy();
		serverToClient.destroy();
		rmSync(root, { recursive: true, force: true });
	});
	const initialized = await client.sendRequest<InitializeResult>('initialize', {
		processId: null,
		rootUri: pathToFileURL(root).href,
		capabilities: { workspace: { didChangeWatchedFiles: { dynamicRegistration: dynamic } } },
		initializationOptions: { compilerBackend: 'automatic' },
	});
	await client.sendNotification('initialized', {});
	const open = async (directory: string) => {
		mkdirSync(directory, { recursive: true });
		writeFileSync(path.join(directory, 'tsconfig.json'), '{}');
		const uri = pathToFileURL(path.join(directory, 'app.ts')).href;
		await client.sendNotification('textDocument/didOpen', {
			textDocument: { uri, languageId: 'typescript', version: 1, text: '' },
		});
		await client.sendRequest('textDocument/hover', {
			textDocument: { uri },
			position: { line: 0, character: 0 },
		});
		return uri;
	};
	return { root, client, workers, fallbacks, registrations, initialized, open };
}

for (const dynamic of [false, true]) {
	test(
		`watched-file ${dynamic ? 'dynamic registration' : 'static glob'} and Project routing`,
		{ timeout: 10_000 },
		async (t) => {
			const f = await fixture(t, dynamic);
			const uri = await f.open(path.join(f.root, 'one'));
			const other = await f.open(path.join(f.root, 'two'));
			if (dynamic) {
				assert.equal(f.registrations.length, 1);
				assert.equal(f.registrations[0].registrations[0].method, 'workspace/didChangeWatchedFiles');
				assert.deepEqual(f.registrations[0].registrations[0].registerOptions, {
					watchers: [{ globPattern: WATCHED_FILES_GLOB }],
				});
			} else {
				assert.deepEqual(f.initialized.capabilities.experimental, {
					litWatchedFiles: { watchers: [{ globPattern: WATCHED_FILES_GLOB }] },
				});
			}
			const changes = [
				{ uri: pathToFileURL(path.join(f.root, 'one/created.ts')).href, type: 1 },
				{ uri: pathToFileURL(path.join(f.root, 'one/changed.ts')).href, type: 2 },
				{ uri: pathToFileURL(path.join(f.root, 'one/deleted.ts')).href, type: 3 },
			];
			await f.client.sendNotification('workspace/didChangeWatchedFiles', { changes });
			await f.client.sendRequest('textDocument/hover', {
				textDocument: { uri },
				position: { line: 0, character: 0 },
			});
			await f.client.sendRequest('textDocument/hover', {
				textDocument: { uri: other },
				position: { line: 0, character: 0 },
			});
			assert.deepEqual(
				f.workers[0].jobs.flatMap((job) => job.fileChanges ?? []),
				changes,
			);
			assert.deepEqual(
				f.workers[1].jobs.flatMap((job) => job.fileChanges ?? []),
				[],
			);
		},
	);
}

test(
	'fallback notifications are once per Project per server process across settings changes',
	{ timeout: 10_000 },
	async (t) => {
		const reason = "TypeScript 7.1 rejected the Project config: Option 'target' has been removed.";
		const f = await fixture(t, false, reason);
		const uri = await f.open(path.join(f.root, 'one'));
		const other = await f.open(path.join(f.root, 'two'));
		assert.equal(f.fallbacks.length, 2);
		assert.deepEqual(
			f.fallbacks.map((value) => value.configFile).sort(),
			f.workers.map((value) => value.config).sort(),
		);
		for (const compilerBackend of ['typescript6', 'automatic']) {
			await f.client.sendNotification('workspace/didChangeConfiguration', {
				settings: { litlupe: { compilerBackend } },
			});
			for (const document of [uri, other]) {
				await f.client.sendRequest('textDocument/hover', {
					textDocument: { uri: document },
					position: { line: 0, character: 0 },
				});
			}
		}
		assert.equal(f.workers.length, 6);
		assert.deepEqual(
			f.workers.map((worker) => worker.backend),
			['automatic', 'automatic', 'typescript6', 'typescript6', 'automatic', 'automatic'],
		);
		assert.equal(f.fallbacks.length, 2);
		assert.ok(f.fallbacks.every((value) => value.reason === reason));
	},
);

test('moving an editor into an existing disabled parent clears its diagnostics once', async (t) => {
	const f = await fixture(t, true);
	const parentUri = await f.open(f.root);
	const nested = path.join(f.root, 'nested');
	const uri = await f.open(nested);
	const cleared: number[] = [];
	f.client.onNotification('textDocument/publishDiagnostics', (p) => {
		if (p.uri === uri && p.diagnostics.length === 0) {
			cleared.push(p.version);
		}
	});
	const parent = path.join(f.root, 'tsconfig.json');
	writeFileSync(
		parent,
		JSON.stringify({
			compilerOptions: { plugins: [{ name: '@litlupe/ts-plugin', disable: true }] },
		}),
	);
	const notify = (file: string, type: number) =>
		f.client.sendNotification('workspace/didChangeWatchedFiles', {
			changes: [{ uri: pathToFileURL(file).href, type }],
		});
	await notify(parent, 2);
	assert.equal(
		await f.client.sendRequest('textDocument/hover', {
			textDocument: { uri: parentUri },
			position: { line: 0, character: 0 },
		}),
		null,
	);
	assert.deepEqual(cleared, []);
	const config = path.join(nested, 'tsconfig.json');
	rmSync(config);
	await notify(config, 3);
	const hover = await f.client.sendRequest('textDocument/hover', {
		textDocument: { uri },
		position: { line: 0, character: 0 },
	});
	assert.equal(hover, null);
	assert.deepEqual(cleared, [1]);
	assert.equal(f.workers[1].disposed, true);
});

test('a late config deletion notification does not invalidate a newly assigned parent', async (t) => {
	const f = await fixture(t, true);
	await f.open(f.root);
	const nested = path.join(f.root, 'nested');
	const uri = await f.open(nested);
	const config = path.join(nested, 'tsconfig.json');
	rmSync(config);
	const hover = () =>
		f.client.sendRequest('textDocument/hover', {
			textDocument: { uri },
			position: { line: 0, character: 0 },
		});
	await hover();
	await f.client.sendNotification('workspace/didChangeWatchedFiles', {
		changes: [{ uri: pathToFileURL(config).href, type: 3 }],
	});
	await hover();
	assert.deepEqual(
		f.workers[0].jobs.flatMap((job) => job.fileChanges ?? []),
		[],
	);
});
