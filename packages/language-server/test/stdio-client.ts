import type { PublishDiagnosticsParams } from 'vscode-languageserver/node.js';

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} from 'vscode-jsonrpc/node.js';

export interface StdioClientOptions {
	nodeArgs?: string[];
	script?: string;
	env?: NodeJS.ProcessEnv;
}

export function startStdioClient(options: StdioClientOptions = {}) {
	const script =
		options.script ??
		process.env.LITLUPE_SERVER_SCRIPT ??
		path.resolve(import.meta.dirname, '../lib/cli.js');
	const child = spawn(process.execPath, [...(options.nodeArgs ?? []), script, '--stdio'], {
		stdio: 'pipe',
		env: options.env ?? process.env,
	});
	const exited = once(child, 'exit');
	let stderr = '';
	child.stderr.on('data', (chunk) => {
		stderr += String(chunk);
	});
	const client = createMessageConnection(
		new StreamMessageReader(child.stdout),
		new StreamMessageWriter(child.stdin),
	);
	let waiting: { uri?: string; resolve: (params: PublishDiagnosticsParams) => void } | undefined;
	client.onNotification('textDocument/publishDiagnostics', (params: PublishDiagnosticsParams) => {
		if (waiting && (waiting.uri == null || params.uri === waiting.uri)) {
			const resolve = waiting.resolve;
			waiting = undefined;
			resolve(params);
		}
	});
	client.listen();

	return {
		client,
		pid: child.pid!,
		nextDiagnostics: (uri?: string) =>
			new Promise<PublishDiagnosticsParams>((resolve) => {
				waiting = { uri, resolve };
			}),
		async shutdown() {
			if (child.exitCode == null) {
				await client.sendRequest('shutdown');
				await client.sendNotification('exit');
				const [code] = await exited;
				assert.equal(code, 0);
			}
			assert.equal(stderr, '');
		},
		async dispose() {
			client.dispose();
			if (child.exitCode == null) {
				child.kill();
			}
			await exited;
		},
	};
}
