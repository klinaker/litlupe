import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, onTestFinished } from 'vitest';

import { startStdioClient } from './stdio-client.js';

const rule = 'no-unknown-tag-name';
const option = (severity: string) => ({ rules: { [rule]: severity } });
const plugins = (severity: string) => ({
	plugins: [{ name: 'ts-lit-plugin', ...option(severity) }],
});

for (const compilerBackend of ['typescript6', 'automatic']) {
	test.each([false, true])(
		`stdio ${compilerBackend} reloads external customHtmlData (dynamic %s)`,
		{ timeout: 15000 },
		async (dynamic) => {
			const root = mkdtempSync(join(tmpdir(), 'lit-html-data-'));
			const project = join(root, 'src');
			mkdirSync(project);
			const file = join(project, 'app.ts');
			const uri = pathToFileURL(file).href;
			const text = 'html`<other-widget></other-widget>`;';
			const data = join(dynamic ? project : root, 'custom.json');
			const writeData = (known: boolean) =>
				writeFileSync(
					data,
					JSON.stringify({
						version: 1.1,
						tags: known ? [{ name: 'other-widget', attributes: [] }] : [],
					}),
				);
			writeData(true);
			writeFileSync(file, text);
			writeFileSync(join(project, 'tsconfig.json'), '{}');
			writeFileSync(
				join(project, '.litluperc.json'),
				JSON.stringify({
					...option('error'),
					customHtmlData: [dynamic ? './custom.json' : '../custom.json'],
				}),
			);
			const stdio = startStdioClient();
			const { client } = stdio;
			onTestFinished(async () => {
				await stdio.dispose();
				rmSync(root, { recursive: true, force: true });
			});
			let backend: string | undefined;
			client.onNotification('litlupe/project', (s: { backend?: string }) => {
				backend = s.backend;
			});
			client.onRequest('client/registerCapability', () => null);
			await client.sendRequest('initialize', {
				processId: null,
				rootUri: pathToFileURL(project).href,
				capabilities: {
					experimental: { litlupe: 1 },
					workspace: { didChangeWatchedFiles: { dynamicRegistration: dynamic } },
				},
				initializationOptions: { compilerBackend },
			});
			await client.sendNotification('initialized', {});
			const opened = stdio.nextDiagnostics(uri);
			await client.sendNotification('textDocument/didOpen', {
				textDocument: { uri, version: 1, languageId: 'typescript', text },
			});
			assert.deepEqual((await opened).diagnostics, []);
			for (const known of [false, true]) {
				const pending = stdio.nextDiagnostics(uri);
				writeData(known);
				if (dynamic) {
					await client.sendNotification('workspace/didChangeWatchedFiles', {
						changes: [{ uri: pathToFileURL(data).href, type: 2 }],
					});
					const hover = await client.sendRequest('textDocument/hover', {
						textDocument: { uri },
						position: { line: 0, character: text.indexOf('other-widget') + 1 },
					});
					assert.equal(hover != null, known);
				}
				const { diagnostics, version } = await pending;
				assert.equal(version, 1);
				assert.deepEqual(
					diagnostics.map((d) => [d.severity, d.source?.includes(rule)]),
					known ? [] : [[1, true]],
				);
				assert.equal(backend, compilerBackend === 'automatic' ? 'typescript71' : 'typescript6');
			}
			await stdio.shutdown();
		},
	);

	test.each([false, true])(
		`stdio ${compilerBackend} reloads inherited rules (dynamic %s)`,
		{ timeout: 25000 },
		async (dynamic) => {
			const root = mkdtempSync(join(tmpdir(), 'lit-inherited-'));
			const project = join(root, 'src');
			mkdirSync(project);
			const base = join(root, 'base.json');
			const leaf = join(project, 'tsconfig.json');
			const file = join(project, 'app.ts');
			const uri = pathToFileURL(file).href;
			const text = 'html`<other-widget></other-widget>`;';
			const inherited = { extends: '../base', files: ['app.ts'] };
			writeFileSync(file, text);
			writeFileSync(base, JSON.stringify({ compilerOptions: plugins('error') }));
			writeFileSync(leaf, JSON.stringify(inherited));
			const stdio = startStdioClient();
			const { client } = stdio;
			onTestFinished(async () => {
				await stdio.dispose();
				rmSync(root, { recursive: true, force: true });
			});
			let current: { backend?: string; settings: { rules: Record<string, string> } } | undefined;
			client.onNotification('litlupe/project', (s: typeof current) => {
				current = s;
			});
			client.onRequest('client/registerCapability', () => null);
			await client.sendRequest('initialize', {
				processId: null,
				rootUri: pathToFileURL(root).href,
				capabilities: {
					experimental: { litlupe: 1 },
					workspace: { didChangeWatchedFiles: { dynamicRegistration: dynamic } },
				},
				initializationOptions: { compilerBackend },
			});
			await client.sendNotification('initialized', {});

			async function check(
				stage: string,
				expected: 'off' | 'error' | 'warn',
				change: () => unknown,
			) {
				const pending = stdio.nextDiagnostics(uri);
				await change();
				const { diagnostics, version } = await pending;
				assert.equal(version, 1);
				assert.equal(current?.settings.rules[rule], expected, stage);
				assert.deepEqual(
					diagnostics.map((d) => d.severity),
					expected === 'off' ? [] : [expected === 'error' ? 1 : 2],
					stage,
				);
				assert.equal(
					current?.backend,
					compilerBackend === 'automatic' ? 'typescript71' : 'typescript6',
					stage,
				);
			}

			const write = (path: string, value: unknown) => () => {
				writeFileSync(path, JSON.stringify(value));
				if (dynamic) {
					return client.sendNotification('workspace/didChangeWatchedFiles', {
						changes: [{ uri: pathToFileURL(path).href, type: 2 }],
					});
				}
			};
			const override = (settings: object) => () =>
				client.sendNotification('workspace/didChangeConfiguration', {
					settings: { compilerBackend, ...settings },
				});
			await check('inherited', 'error', () =>
				client.sendNotification('textDocument/didOpen', {
					textDocument: { uri, version: 1, languageId: 'typescript', text },
				}),
			);
			await check('edited base', 'warn', write(base, { compilerOptions: plugins('warn') }));
			await check(
				'replaced plugin list',
				'off',
				write(leaf, { ...inherited, compilerOptions: { plugins: [] } }),
			);
			await check('restored inheritance', 'warn', write(leaf, inherited));
			await check(
				'shared overrides legacy',
				'error',
				write(join(project, '.litluperc.json'), option('error')),
			);
			await check('explicit host override', 'off', override(option('off')));
			await check('cleared host override', 'error', override({}));
			await check('cleared shared options', 'warn', write(join(project, '.litluperc.json'), {}));
			await check('removed plugin', 'off', write(base, { compilerOptions: {} }));
			await stdio.shutdown();
		},
	);
}

test.each(['external JSON', 'local JSONC'])(
	'a disabled project observes its %s base even without a worker',
	{ timeout: 15000 },
	async (kind) => {
		const root = mkdtempSync(join(tmpdir(), 'lit-inherited-disabled-'));
		const project = join(root, 'src');
		mkdirSync(project);
		const basePath = kind === 'external JSON' ? '../base.json' : './base.jsonc';
		const base = join(project, basePath);
		const file = join(project, 'app.ts');
		const uri = pathToFileURL(file).href;
		const text = 'html`<other-widget></other-widget>`;';
		writeFileSync(file, '');
		writeFileSync(join(project, 'tsconfig.json'), JSON.stringify({ extends: basePath }));
		writeFileSync(
			base,
			JSON.stringify({
				compilerOptions: {
					plugins: [{ name: 'ts-lit-plugin', disable: true, ...option('error') }],
				},
			}),
		);
		const stdio = startStdioClient();
		const { client } = stdio;
		onTestFinished(async () => {
			await stdio.dispose();
			rmSync(root, { recursive: true, force: true });
		});
		client.onRequest('client/registerCapability', () => null);
		await client.sendRequest('initialize', {
			processId: null,
			rootUri: pathToFileURL(project).href,
			capabilities: { workspace: { didChangeWatchedFiles: { dynamicRegistration: true } } },
		});
		await client.sendNotification('initialized', {});
		const disabled = stdio.nextDiagnostics(uri);
		await client.sendNotification('textDocument/didOpen', {
			textDocument: { uri, version: 3, languageId: 'typescript', text },
		});
		assert.deepEqual((await disabled).diagnostics, []);
		const enabled = stdio.nextDiagnostics(uri);
		writeFileSync(base, JSON.stringify({ compilerOptions: plugins('error') }));
		const result = await enabled;
		assert.equal(result.version, 3);
		assert.deepEqual(
			result.diagnostics.map((d) => d.severity),
			[1],
		);
		await stdio.shutdown();
	},
);

test(
	'a shared-file notification cannot consume an inherited program change in the same batch',
	{ timeout: 15000 },
	async (t) => {
		const root = mkdtempSync(join(tmpdir(), 'lit-inherited-batch-'));
		const base = join(root, 'base.json');
		const shared = join(root, '.litluperc.json');
		const uri = pathToFileURL(join(root, 'app.ts')).href;
		const text = 'html`<other-widget></other-widget>`;';
		writeFileSync(join(root, 'app.ts'), text);
		writeFileSync(
			join(root, 'element.ts'),
			'class Widget extends HTMLElement {} customElements.define("other-widget",Widget);',
		);
		writeFileSync(base, '{"files":["app.ts","element.ts"]}');
		writeFileSync(join(root, 'tsconfig.json'), '{"extends":"./base.json"}');
		const stdio = startStdioClient();
		t.onTestFinished(async () => {
			await stdio.dispose();
			rmSync(root, { recursive: true, force: true });
		});
		const { client } = stdio;
		client.onRequest('client/registerCapability', () => null);
		await client.sendRequest('initialize', {
			processId: null,
			rootUri: pathToFileURL(root).href,
			capabilities: { workspace: { didChangeWatchedFiles: { dynamicRegistration: true } } },
		});
		await client.sendNotification('initialized', {});
		const opened = stdio.nextDiagnostics(uri);
		await client.sendNotification('textDocument/didOpen', {
			textDocument: { uri, version: 1, languageId: 'typescript', text },
		});
		await opened;
		const definition = () =>
			client.sendRequest('textDocument/definition', {
				textDocument: { uri },
				position: { line: 0, character: text.indexOf('other-widget') + 1 },
			});
		assert.ok(await definition());
		writeFileSync(shared, '{}');
		writeFileSync(base, '{"files":["app.ts"]}');
		await client.sendNotification('workspace/didChangeWatchedFiles', {
			changes: [shared, base].map((file) => ({ uri: pathToFileURL(file).href, type: 2 })),
		});
		assert.equal(await definition(), null);
		await stdio.shutdown();
	},
);
