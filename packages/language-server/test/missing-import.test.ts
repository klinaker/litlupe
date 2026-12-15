import type {
	CompletionList,
	Diagnostic,
	PublishDiagnosticsParams,
	WorkspaceEdit,
} from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} from 'vscode-jsonrpc/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { createConnection } from 'vscode-languageserver/node';

import { startLitLanguageServer } from '../lib/server.js';

const fixtureDir = path.resolve(import.meta.dirname, './fixture/missing-import');

test(
	'missing import of a custom element defined elsewhere reports no-missing-import and inserts the import',
	{ timeout: 120_000 },
	async () => {
		const clientToServer = new PassThrough();
		const serverToClient = new PassThrough();
		const server = createConnection(
			new StreamMessageReader(clientToServer),
			new StreamMessageWriter(serverToClient),
		);
		const client = createMessageConnection(
			new StreamMessageReader(serverToClient),
			new StreamMessageWriter(clientToServer),
		);
		startLitLanguageServer(server);
		client.listen();

		client.onRequest('workspace/configuration', () => [null]);
		const published = diagnosticsFor(client);

		try {
			const uri = pathToFileURL(path.join(fixtureDir, 'app.ts')).href;
			const original = readFileSync(path.join(fixtureDir, 'app.ts'), 'utf8');
			await client.sendRequest('initialize', {
				processId: null,
				rootUri: pathToFileURL(fixtureDir).href,
				workspaceFolders: [{ uri: pathToFileURL(fixtureDir).href, name: 'missing-import' }],
				capabilities: {
					workspace: { configuration: true },
					textDocument: {
						synchronization: { dynamicRegistration: false },
						completion: { completionItem: { resolveSupport: { properties: ['documentation'] } } },
						hover: {},
						definition: {},
						rename: {},
						codeAction: {},
						signatureHelp: {},
					},
				},
				initializationOptions: {
					rules: {
						'no-missing-import': 'warn',
						'no-unknown-tag-name': 'warn',
					},
				},
			});
			await client.sendNotification('initialized', {});

			const appOpened = published.next(uri);
			await client.sendNotification('textDocument/didOpen', {
				textDocument: { uri, languageId: 'typescript', version: 1, text: original },
			});
			const diagnostics = await appOpened;
			const missingImport = diagnostics.find(isMissingImport);
			assert.ok(
				missingImport,
				`expected no-missing-import, got ${JSON.stringify(diagnostics.map((diagnostic) => ({ source: diagnostic.source, message: diagnostic.message })))}`,
			);

			const elementUri = pathToFileURL(path.join(fixtureDir, 'my-element.ts')).href;
			const elementOriginal = readFileSync(path.join(fixtureDir, 'my-element.ts'), 'utf8');
			const elementOpened = published.next(elementUri);
			const appAfterElementOpen = published.next(uri);
			await client.sendNotification('textDocument/didOpen', {
				textDocument: {
					uri: elementUri,
					languageId: 'typescript',
					version: 1,
					text: elementOriginal,
				},
			});
			await elementOpened;
			await appAfterElementOpen;
			const withoutDefinition = published.next(uri);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri: elementUri, version: 2 },
				contentChanges: [{ text: 'export class MyElement extends HTMLElement {}\n' }],
			});
			const cleared = await withoutDefinition;
			assert.equal(
				cleared.some(isMissingImport),
				false,
				`removing the element definition should refresh app.ts, got ${JSON.stringify(cleared)}`,
			);
			const restored = published.next(uri);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri: elementUri, version: 3 },
				contentChanges: [{ text: elementOriginal }],
			});
			const back = await restored;
			assert.ok(
				back.some(isMissingImport),
				'restoring the element definition should report no-missing-import on app.ts again',
			);

			const outside = await client.sendRequest<CompletionList>('textDocument/completion', {
				textDocument: { uri },
				position: { line: 0, character: 0 },
			});
			assert.deepEqual(outside.items, []);

			const signature = await client.sendRequest<{ signatures: unknown[] }>(
				'textDocument/signatureHelp',
				{
					textDocument: { uri },
					position: missingImport.range.start,
				},
			);
			assert.deepEqual(signature.signatures, []);

			const actions = await client.sendRequest<Array<{ title: string; edit?: WorkspaceEdit }>>(
				'textDocument/codeAction',
				{
					textDocument: { uri },
					range: missingImport.range,
					context: { diagnostics: [missingImport] },
				},
			);
			const edits = actions.flatMap((action) => action.edit?.changes?.[uri] ?? []);
			assert.equal(edits.length, 1);
			assert.match(edits[0].newText, /import "\.\/my-element"/);
			const fixed = TextDocument.applyEdits(
				TextDocument.create(uri, 'typescript', 1, original),
				edits,
			);
			assert.equal(fixed, `import "./my-element";\n${original}`);
			const afterEdit = published.next(uri);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri, version: 2 },
				contentChanges: [{ text: fixed }],
			});
			const remaining = await afterEdit;
			assert.equal(
				remaining.some(isMissingImport),
				false,
				`unsaved import should clear no-missing-import, got ${JSON.stringify(remaining)}`,
			);
		} finally {
			await Promise.race([
				client.sendRequest('shutdown').catch(() => {}),
				new Promise((resolve) => setTimeout(resolve, 2000)),
			]);
			client.dispose();
			server.dispose();
			clientToServer.destroy();
			serverToClient.destroy();
		}
	},
);

function diagnosticsFor(client: ReturnType<typeof createMessageConnection>): {
	next(uri: string): Promise<Diagnostic[]>;
} {
	const pending = new Map<string, Diagnostic[][]>();
	const waiting = new Map<string, (diagnostics: Diagnostic[]) => void>();
	client.onNotification('textDocument/publishDiagnostics', (params: PublishDiagnosticsParams) => {
		const resolve = waiting.get(params.uri);
		if (resolve != null) {
			waiting.delete(params.uri);
			resolve(params.diagnostics);
			return;
		}
		const queued = pending.get(params.uri) ?? [];
		queued.push(params.diagnostics);
		pending.set(params.uri, queued);
	});
	return {
		next(uri: string): Promise<Diagnostic[]> {
			const queued = pending.get(uri);
			const diagnostics = queued?.shift();
			if (diagnostics != null) {
				return Promise.resolve(diagnostics);
			}
			return new Promise((resolve) => waiting.set(uri, resolve));
		},
	};
}

function isMissingImport(diagnostic: Diagnostic): boolean {
	return (
		String(diagnostic.source).includes('no-missing-import') ||
		String(diagnostic.message).includes('Missing import')
	);
}
