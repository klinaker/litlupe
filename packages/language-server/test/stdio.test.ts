import type {
	CodeAction,
	CompletionItem,
	Hover,
	Location,
	WorkspaceEdit,
} from 'vscode-languageserver/node.js';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, vi } from 'vitest';

import { startStdioClient } from './stdio-client.js';

for (const compilerBackend of ['automatic', 'typescript6'] as const) {
	test(
		`stdio ${compilerBackend} serves Lit operations and clears diagnostics after an Overlay edit`,
		{ timeout: 30_000 },
		async () => {
			const fixtureDir =
				process.env.LITLUPE_FIXTURE_DIR ??
				path.resolve(import.meta.dirname, './fixture/missing-import');
			const stdio = startStdioClient({
				env: { ...process.env, LITLUPE_PERFORMANCE: '1' },
			});
			const { client, nextDiagnostics } = stdio;
			const logs: string[] = [];

			type Status = {
				version: number;
				backend?: string;
				settings: { compilerBackend: string; maxProjectImportDepth: number; strict: boolean };
				defaults: Record<string, string>;
			};

			let status: Status | undefined;
			client.onNotification('litlupe/project', (value: Status) => {
				status = value;
			});
			client.onNotification('window/logMessage', (params: { message: string }) =>
				logs.push(params.message),
			);
			try {
				const initialized = await client.sendRequest<{ capabilities: Record<string, unknown> }>(
					'initialize',
					{
						processId: null,
						rootUri: pathToFileURL(fixtureDir).href,
						capabilities: { experimental: { litlupe: 1 } },
						initializationOptions: { compilerBackend, strict: true, logging: 'verbose' },
					},
				);
				assert.ok(!('signatureHelpProvider' in initialized.capabilities));
				await client.sendNotification('initialized', {});
				const uri = pathToFileURL(path.join(fixtureDir, 'app.ts')).href;
				const original =
					`import "./my-element";\n${readFileSync(path.join(fixtureDir, 'app.ts'), 'utf8')}` +
					'\ncss`:host { color: red; }`;\n';
				const invalid =
					original.replace('<my-element>', '<my-element .somepropertythatdoesntexist="${true}">') +
					'\nhtml`<div .titel=${"hello"}></div>`;\n' +
					'css`\n:host { color: ; }\n`;\n';
				const opened = nextDiagnostics(uri);
				await client.sendNotification('textDocument/didOpen', {
					textDocument: { uri, languageId: 'typescript', version: 1, text: invalid },
				});
				const diagnostics = (await opened).diagnostics;
				assert.ok(
					diagnostics.some((diagnostic) =>
						diagnostic.message.includes('somepropertythatdoesntexist'),
					),
					JSON.stringify(diagnostics),
				);
				assert.ok(
					diagnostics.some((diagnostic) => diagnostic.source === 'litlupe(no-invalid-css)'),
					JSON.stringify(diagnostics),
				);
				assert.equal(status?.version, 1);
				assert.equal(
					status.backend,
					compilerBackend === 'automatic' ? 'typescript71' : 'typescript6',
				);
				assert.equal(status.settings.strict, true);
				assert.equal(status.settings.maxProjectImportDepth, -1);
				assert.equal(status.settings.compilerBackend, compilerBackend);
				assert.ok(status.defaults['no-missing-import']);
				const atTag = {
					textDocument: { uri },
					position: { line: 3, character: invalid.split('\n')[3].indexOf('my-element') + 3 },
				};
				const inside = await client.sendRequest<{ items: CompletionItem[] }>(
					'textDocument/completion',
					atTag,
				);
				const tagItem = inside.items.find((item) => item.label === 'my-element');
				assert.ok(tagItem, JSON.stringify(inside));
				const resolved = await client.sendRequest<CompletionItem>(
					'completionItem/resolve',
					tagItem,
				);
				assert.equal(resolved.label, 'my-element');
				assert.ok(await client.sendRequest<Hover | null>('textDocument/hover', atTag));
				const locations = await client.sendRequest<Location[]>('textDocument/definition', atTag);
				assert.ok(locations.some((location) => location.uri.endsWith('my-element.ts')));
				const rename = await client.sendRequest<WorkspaceEdit>('textDocument/rename', {
					...atTag,
					newName: 'renamed-element',
				});
				assert.ok(
					rename.changes?.[uri]?.some((edit) => edit.newText === 'renamed-element'),
					JSON.stringify(rename),
				);
				const typo = diagnostics.find((diagnostic) => diagnostic.message.includes("'titel'"));
				assert.ok(typo, JSON.stringify(diagnostics));
				const actions = await client.sendRequest<CodeAction[]>('textDocument/codeAction', {
					textDocument: { uri },
					range: typo.range,
					context: { diagnostics: [typo] },
				});
				assert.ok(
					actions.some((action) =>
						action.edit?.changes?.[uri]?.some((edit) => edit.newText === 'title'),
					),
					JSON.stringify(actions),
				);
				const changed = nextDiagnostics(uri);
				await client.sendNotification('textDocument/didChange', {
					textDocument: { uri, version: 2 },
					contentChanges: [{ text: original }],
				});
				const completion = await client.sendRequest<{ items: unknown[] }>(
					'textDocument/completion',
					{
						textDocument: { uri },
						position: { line: 0, character: 0 },
					},
				);
				assert.deepEqual(completion.items, []);
				await assert.rejects(
					client.sendRequest('completionItem/resolve', tagItem),
					(error: unknown) => (error as { code: number }).code === -32801,
				);
				assert.deepEqual((await changed).diagnostics, []);
				await stdio.shutdown();
				assert.ok(logs.some((message) => /Analyzed \d+ files/.test(message)));
				const timings = logs
					.filter((message) => message.startsWith('Lit performance '))
					.map((message) => JSON.parse(message.slice('Lit performance '.length)));
				for (const operation of [
					'diagnostics',
					'completion',
					'resolve',
					'hover',
					'definition',
					'rename',
					'codeAction',
				]) {
					assert.ok(
						timings.some((timing) => timing.operation === operation),
						operation,
					);
				}
				assert.ok(
					timings.every(
						(timing) =>
							timing.backend === (compilerBackend === 'automatic' ? 'typescript71' : 'typescript6'),
					),
					JSON.stringify(timings),
				);
			} finally {
				await stdio.dispose();
			}
		},
	);
}

async function temporaryServer(
	t: import('vitest').TestContext,
	trigger?: 'startup' | 'config' | 'crash',
) {
	const root = mkdtempSync(path.join(tmpdir(), 'lit-stdio71-'));
	const script =
		process.env.LITLUPE_SERVER_SCRIPT ?? path.resolve(import.meta.dirname, '../lib/cli.js');
	const configFile = path.join(root, 'tsconfig.json');
	writeFileSync(
		configFile,
		JSON.stringify({
			compilerOptions: {
				target: trigger === 'config' ? 'es5' : 'es2022',
				noEmit: true,
				strict: true,
			},
			include: ['*.ts'],
		}),
	);
	const element = path.join(root, 'element.ts');
	const definition = (type: string) =>
		`export class TestElement extends HTMLElement { value!: ${type}; } customElements.define("test-element", TestElement);`;
	writeFileSync(element, definition('string'));
	const file = path.join(root, 'app.ts');
	const text = 'import "./element";\nhtml`<test-element .value=${"hello"}></test-element>`;';
	writeFileSync(file, text);
	const args: string[] = [];
	if (trigger === 'startup' || trigger === 'crash') {
		// Test-only preload inherited by Project workers. Exercise the real stdio server and
		// real compiler process failures without adding fault-injection settings to production.
		const preload = path.join(root, 'fault.cjs');
		writeFileSync(
			preload,
			`
const { isMainThread } = require("node:worker_threads");
if (!isMainThread) {
	const cp = require("node:child_process");
	let compiler;
	const spawn = cp.spawn;
	cp.spawn = function (...args) {
    const native = String(args[0]).includes("typescript-");
    if (native && ${trigger === 'startup'}) throw new Error("forced API startup failure");
    const child = spawn(...args);
    if(native) compiler=child;
    return child;
 };
 require("node:module").syncBuiltinESMExports();
 const {TypeScript71Backend} = require(${JSON.stringify(path.join(path.dirname(script), 'typescript71-backend.js'))});
 const original=TypeScript71Backend.prototype.withSnapshot;
 TypeScript71Backend.prototype.withSnapshot=function(...args){compiler.kill("SIGKILL");return original.apply(this,args);};
}
`,
		);
		args.push('--require', preload);
	}
	const stdio = startStdioClient({
		nodeArgs: args,
		script,
		env: { ...process.env, LITLUPE_PERFORMANCE: '1' },
	});
	const { client } = stdio;
	const fallbacks: Array<{ configFile: string; reason: string }> = [];
	const timings: Array<{ operation: string; backend: string }> = [];
	const errors: string[] = [];
	client.onNotification('litlupe/compilerBackendFallback', (params) => fallbacks.push(params));
	client.onNotification('window/logMessage', (params: { type: number; message: string }) => {
		if (params.message.startsWith('Lit performance ')) {
			timings.push(JSON.parse(params.message.slice('Lit performance '.length)));
		}
		if (params.type === 1) {
			errors.push(params.message);
		}
	});
	const uri = pathToFileURL(file).href;
	const next = () => stdio.nextDiagnostics(uri);
	t.onTestFinished(async () => {
		try {
			await stdio.shutdown();
		} finally {
			await stdio.dispose();
			rmSync(root, { recursive: true, force: true });
		}
	});
	await client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(root).href,
		capabilities: {},
		initializationOptions: { compilerBackend: 'automatic', strict: true, logging: 'off' },
	});
	await client.sendNotification('initialized', {});
	const opening = next();
	await client.sendNotification('textDocument/didOpen', {
		textDocument: { uri, languageId: 'typescript', version: 1, text },
	});
	assert.deepEqual((await opening).diagnostics, [], errors.join('\n'));
	return {
		client,
		pid: stdio.pid,
		uri,
		text,
		element,
		definition,
		configFile,
		next,
		timings,
		fallbacks,
		errors,
	};
}

test(
	'stdio TypeScript 7.1 refreshes diagnostics after a watched-file notification and an Overlay edit',
	{ timeout: 30_000 },
	async (t) => {
		const f = await temporaryServer(t);
		const changed = f.next();
		writeFileSync(f.element, f.definition('number'));
		await f.client.sendNotification('workspace/didChangeWatchedFiles', {
			changes: [{ uri: pathToFileURL(f.element).href, type: 2 }],
		});
		assert.ok(
			(await changed).diagnostics.some((d) => d.source?.includes('no-incompatible-type-binding')),
		);
		const edited = f.next();
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.uri, version: 2 },
			contentChanges: [{ text: f.text.replace('"hello"', '123') }],
		});
		assert.deepEqual((await edited).diagnostics, []);
		assert.deepEqual(f.fallbacks, []);
		assert.ok(f.timings.length >= 3);
		assert.ok(f.timings.every((timing) => timing.backend === 'typescript71'));
		assert.deepEqual(f.errors, []);
	},
);

for (const trigger of ['startup', 'config', 'crash'] as const) {
	test(
		`stdio ${trigger} fallback notifies once and continues Lit analysis with TypeScript 6`,
		{ timeout: 30_000 },
		async (t) => {
			const f = await temporaryServer(t, trigger);
			assert.equal(f.fallbacks.length, 1);
			assert.equal(f.fallbacks[0].configFile, f.configFile);
			assert.match(
				f.fallbacks[0].reason,
				trigger === 'startup'
					? /failed to start.*forced API startup failure/
					: trigger === 'config'
						? /rejected.*target/
						: /crashed again/,
			);
			if (trigger === 'crash') {
				assert.equal(
					f.errors.filter((error) => /EOF|EPIPE/.test(error)).length,
					2,
					f.errors.join('\n'),
				);
			}
			const changed = f.next();
			await f.client.sendNotification('textDocument/didChange', {
				textDocument: { uri: f.uri, version: 2 },
				contentChanges: [{ text: f.text + '\nhtml`<div .litinvalidproperty=${true}></div>`;' }],
			});
			assert.ok((await changed).diagnostics.some((d) => d.message.includes('litinvalidproperty')));
			const hover = await f.client.sendRequest<Hover>('textDocument/hover', {
				textDocument: { uri: f.uri },
				position: { line: 1, character: 10 },
			});
			assert.ok(hover);
			assert.ok(f.timings.some((timing) => timing.operation === 'hover'));
			assert.ok(f.timings.every((timing) => timing.backend === 'typescript6'));
			assert.equal(f.fallbacks.length, 1);
		},
	);
}

test(
	'no client watcher: disk changes and shared config reload retain the unsaved overlay',
	{ timeout: 15000 },
	async (t) => {
		const f = await temporaryServer(t);
		const change = f.next();
		writeFileSync(f.element, f.definition('number'));
		assert.ok(
			(await change).diagnostics.some((d) => d.source?.includes('no-incompatible-type-binding')),
		);
		const edited = f.next();
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.uri, version: 2 },
			contentChanges: [
				{ text: f.text.replace('"hello"', '123') + '\nhtml`<other-widget></other-widget>`' },
			],
		});
		assert.ok((await edited).diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')));
		const rc = path.join(path.dirname(f.element), '.litluperc.json');
		const reloaded = f.next();
		writeFileSync(
			rc,
			JSON.stringify({ compilerBackend: 'typescript6', rules: { 'no-unknown-tag-name': 'off' } }),
		);
		assert.deepEqual((await reloaded).diagnostics, []);
		assert.equal(f.timings.at(-1)?.backend, 'typescript71'); // explicit initialization option wins
		const reset = f.next();
		await f.client.sendNotification('workspace/didChangeConfiguration', {
			settings: { litlupe: {} },
		});
		assert.deepEqual((await reset).diagnostics, []);
		assert.equal(f.timings.at(-1)?.backend, 'typescript6');
		writeFileSync(rc, '{"strict":42}');
		await vi.waitFor(
			() => assert.ok(f.errors.some((e) => e.includes(rc) && e.includes('strict'))),
			{ timeout: 4000 },
		);
		const fixed = f.next();
		writeFileSync(rc, '{"strict":true}');
		const result = await fixed;
		assert.equal(result.version, 2);
		assert.ok(result.diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')));
		assert.ok(!result.diagnostics.some((d) => d.source?.includes('no-incompatible-type-binding')));
		assert.equal(f.timings.at(-1)?.backend, 'typescript71');
	},
);

test(
	'TS6 reloads tsconfig plugin rules without client file notifications',
	{ timeout: 15_000 },
	async (t) => {
		const f = await temporaryServer(t);
		const switched = f.next();
		await f.client.sendNotification('workspace/didChangeConfiguration', {
			settings: { litlupe: { compilerBackend: 'typescript6', strict: true } },
		});
		await switched;
		const opened = f.next();
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.uri, version: 2 },
			contentChanges: [{ text: f.text + '\nhtml`<other-widget></other-widget>`' }],
		});
		assert.ok((await opened).diagnostics.some((d) => d.source?.includes('no-unknown-tag-name')));
		const tsconfig = JSON.parse(readFileSync(f.configFile, 'utf8'));
		tsconfig.compilerOptions.plugins = [
			{ name: '@litlupe/ts-plugin', rules: { 'no-unknown-tag-name': 'off' } },
		];
		const changed = f.next();
		writeFileSync(f.configFile, JSON.stringify(tsconfig));
		assert.deepEqual((await changed).diagnostics, []);
		assert.equal(f.timings.at(-1)?.backend, 'typescript6');
	},
);

/** Direct child processes of the server: the TypeScript 7.1 API processes its Project workers spawn. */
function serverChildren(pid: number) {
	return execFileSync('ps', ['-axo', 'pid=,ppid=,stat=,args='], { encoding: 'utf8' })
		.split('\n')
		.map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
		.filter((match) => match != null && Number(match[2]) === pid)
		.map((match) => ({
			pid: Number(match![1]),
			zombie: match![3].startsWith('Z'),
			args: match![4],
		}));
}

function nativeProcessPid(serverPid: number): number {
	const native = serverChildren(serverPid).filter(
		(child) => !child.zombie && child.args.includes('--api'),
	);
	assert.equal(native.length, 1, JSON.stringify(native));
	return native[0].pid;
}

function killNativeProcess(serverPid: number): number {
	const pid = nativeProcessPid(serverPid);
	process.kill(pid, 'SIGKILL');
	return pid;
}

/** Fail with a message instead of waiting for the test timeout when the server stops answering. */
function settle<T>(promise: Promise<T>, what: string, ms = 10_000): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(`${what} did not settle within ${ms}ms`)), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

test(
	'stdio TypeScript 7.1 recovers when its native process exits between requests: restart, then TypeScript 6',
	{ timeout: 60_000 },
	async (t) => {
		const f = await temporaryServer(t);
		const typo = f.text.replace('"hello"', '123');
		for (const [index, backend] of (['typescript71', 'typescript6'] as const).entries()) {
			const killed = killNativeProcess(f.pid);
			// Let the idle Project worker observe the exit (and Node close the pipes) before the next request.
			await vi.waitFor(
				() =>
					assert.ok(!serverChildren(f.pid).some((child) => child.pid === killed && !child.zombie)),
				{ timeout: 5_000 },
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
			const version = 2 + index * 2;
			const changed = f.next();
			await f.client.sendNotification('textDocument/didChange', {
				textDocument: { uri: f.uri, version },
				contentChanges: [{ text: typo }],
			});
			// Sent before the debounced diagnostics, so this request is the first to meet the exited process.
			const line = typo.split('\n')[1];
			const actions = await settle(
				f.client.sendRequest<CodeAction[]>('textDocument/codeAction', {
					textDocument: { uri: f.uri },
					range: {
						start: { line: 1, character: line.indexOf('123') },
						end: { line: 1, character: line.indexOf('123') + 3 },
					},
					context: { diagnostics: [] },
				}),
				`codeAction after kill ${index + 1}`,
			);
			assert.ok(Array.isArray(actions));
			const diagnostics = (await settle(changed, `diagnostics after kill ${index + 1}`))
				.diagnostics;
			assert.ok(
				diagnostics.some((d) => d.source?.includes('no-incompatible-type-binding')),
				JSON.stringify(diagnostics),
			);
			const reverted = f.next();
			await f.client.sendNotification('textDocument/didChange', {
				textDocument: { uri: f.uri, version: version + 1 },
				contentChanges: [{ text: f.text }],
			});
			assert.deepEqual((await settle(reverted, 'diagnostics after revert')).diagnostics, []);
			assert.equal(f.timings.at(-1)?.backend, backend);
		}
		assert.equal(f.fallbacks.length, 1);
		assert.match(f.fallbacks[0].reason, /crashed again.*exited/);
		assert.ok(!f.errors.some((error) => /EBADF/.test(error)), f.errors.join('\n'));
		assert.ok(!f.errors.some((error) => /^Error:\s*/.test(error)), f.errors.join('\n'));
	},
);

test(
	'stdio TypeScript 7.1 recovers when its native process is killed while blocked mid-read',
	{ timeout: 30_000 },
	async (t) => {
		const f = await temporaryServer(t);
		const stoppedPid = nativeProcessPid(f.pid);
		let killed = false;
		t.onTestFinished(() => {
			if (!killed) {
				try {
					process.kill(stoppedPid, 'SIGCONT');
					process.kill(stoppedPid, 'SIGKILL');
				} catch {
					// Already gone.
				}
			}
		});
		process.kill(stoppedPid, 'SIGSTOP');
		const typo = f.text.replace('"hello"', '123');
		const changed = f.next();
		await f.client.sendNotification('textDocument/didChange', {
			textDocument: { uri: f.uri, version: 2 },
			contentChanges: [{ text: typo }],
		});
		let settledEarly = false;
		const hover = f.client
			.sendRequest<Hover>('textDocument/hover', {
				textDocument: { uri: f.uri },
				position: { line: 1, character: 10 },
			})
			.then((result) => {
				settledEarly = true;
				return result;
			});
		// Give the worker time to send the updateSnapshot RPC and block in fs.readSync.
		await new Promise((resolve) => setTimeout(resolve, 250));
		assert.equal(settledEarly, false);
		process.kill(stoppedPid, 'SIGKILL');
		killed = true;
		assert.ok(await settle(hover, 'hover after mid-read kill'));
		const diagnostics = (await settle(changed, 'diagnostics after mid-read kill')).diagnostics;
		assert.ok(
			diagnostics.some((d) => d.source?.includes('no-incompatible-type-binding')),
			JSON.stringify(diagnostics),
		);
		assert.equal(f.timings.at(-1)?.backend, 'typescript71');
		assert.deepEqual(f.fallbacks, []);
		assert.ok(!f.errors.some((error) => /EBADF/.test(error)), f.errors.join('\n'));
		assert.ok(!f.errors.some((error) => /^Error:\s*/.test(error)), f.errors.join('\n'));
	},
);

test(
	'stdio TypeScript 7.1 processes are reaped when their Project worker is replaced',
	{ timeout: 30_000 },
	async (t) => {
		const f = await temporaryServer(t);
		assert.equal(serverChildren(f.pid).filter((child) => !child.zombie).length, 1);
		const switched = f.next();
		await f.client.sendNotification('workspace/didChangeConfiguration', {
			settings: { litlupe: { compilerBackend: 'typescript6' } },
		});
		await settle(switched, 'diagnostics after switching to TypeScript 6');
		assert.equal(f.timings.at(-1)?.backend, 'typescript6');
		await vi.waitFor(() => assert.deepEqual(serverChildren(f.pid), []), { timeout: 5_000 });
	},
);
