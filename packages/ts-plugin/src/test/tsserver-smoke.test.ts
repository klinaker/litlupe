import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

type TsServerResponse = {
	type: 'response';
	request_seq: number;
	success: boolean;
	command: string;
	body?: unknown;
	message?: string;
};

type TsServerDiagnostics = Array<{
	text?: string;
	source?: string;
}>;

type PendingResponse = {
	resolve: (response: TsServerResponse) => void;
	reject: (error: Error) => void;
	timeout: ReturnType<typeof setTimeout>;
};

const require = createRequire(import.meta.url);
const tsserverPath = require.resolve('typescript/lib/tsserver.js');
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeFixture(): { directory: string; filePath: string } {
	const directory = mkdtempSync(join(tmpdir(), 'ts-plugin-tsserver-'));
	const filePath = join(directory, 'src', 'template.ts');
	const pluginLink = join(directory, 'node_modules', '@litlupe', 'ts-plugin');

	mkdirSync(dirname(filePath), { recursive: true });
	mkdirSync(dirname(pluginLink), { recursive: true });
	symlinkSync(packageRoot, pluginLink, 'dir');

	writeFileSync(
		join(directory, 'tsconfig.json'),
		`${JSON.stringify(
			{
				compilerOptions: {
					noEmit: true,
					strict: true,
					plugins: [
						{
							name: '@litlupe/ts-plugin',
							strict: true,
							rules: { 'no-unknown-tag-name': true },
						},
					],
				},
				include: ['src/**/*.ts'],
			},
			null,
			2,
		)}\n`,
	);
	writeFileSync(
		filePath,
		[
			'const html = (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values });',
			'export const template = html`<s-definitely-missing></s-definitely-missing>`;',
		].join('\n') + '\n',
	);

	return { directory, filePath };
}

function startTsServer(directory: string): {
	send: (command: string, args: Record<string, unknown>) => Promise<TsServerResponse>;
	stop: () => Promise<void>;
	logPath: string;
} {
	const logPath = join(directory, 'tsserver.log');
	const server: ChildProcessWithoutNullStreams = spawn(
		process.execPath,
		[
			tsserverPath,
			'--allowLocalPluginLoads',
			'--disableAutomaticTypingAcquisition',
			'--logFile',
			logPath,
			'--logVerbosity',
			'verbose',
		],
		{ cwd: directory, stdio: ['pipe', 'pipe', 'pipe'] },
	);
	let sequence = 0;
	let output = Buffer.alloc(0);
	let stopping = false;
	const pending = new Map<number, PendingResponse>();

	const rejectPending = (error: Error): void => {
		for (const [requestSequence, request] of pending) {
			clearTimeout(request.timeout);
			request.reject(error);
			pending.delete(requestSequence);
		}
	};

	const consumeOutput = (): void => {
		const headerSeparator = Buffer.from('\r\n\r\n');

		while (true) {
			const separatorIndex = output.indexOf(headerSeparator);
			if (separatorIndex === -1) {
				return;
			}

			const header = output.toString('utf8', 0, separatorIndex);
			const lengthMatch = /Content-Length:\s*(\d+)/i.exec(header);
			if (!lengthMatch) {
				throw new Error(`Unexpected tsserver response header: ${header}`);
			}

			const contentLength = Number(lengthMatch[1]);
			const bodyStart = separatorIndex + headerSeparator.length;
			if (output.length < bodyStart + contentLength) {
				return;
			}

			const body = output.toString('utf8', bodyStart, bodyStart + contentLength);
			output = output.subarray(bodyStart + contentLength);

			const message = JSON.parse(body) as TsServerResponse;
			if (message.type !== 'response') {
				continue;
			}

			const request = pending.get(message.request_seq);
			if (!request) {
				continue;
			}
			clearTimeout(request.timeout);
			pending.delete(message.request_seq);
			request.resolve(message);
		}
	};

	server.stdout.on('data', (chunk: Buffer) => {
		output = Buffer.concat([output, chunk]);
		try {
			consumeOutput();
		} catch (error) {
			rejectPending(error instanceof Error ? error : new Error(String(error)));
		}
	});
	server.on('error', (error) => rejectPending(error));
	server.on('exit', (code, signal) => {
		if (!stopping) {
			rejectPending(new Error(`tsserver exited unexpectedly (code=${code}, signal=${signal})`));
		}
	});

	const send = (command: string, args: Record<string, unknown>): Promise<TsServerResponse> => {
		const requestSequence = ++sequence;
		return new Promise((resolveResponse, rejectResponse) => {
			const timeout = setTimeout(() => {
				pending.delete(requestSequence);
				rejectResponse(new Error(`Timed out waiting for tsserver response to ${command}`));
			}, 15_000);
			pending.set(requestSequence, { resolve: resolveResponse, reject: rejectResponse, timeout });
			server.stdin.write(
				`${JSON.stringify({ seq: requestSequence, type: 'request', command, arguments: args })}\n`,
			);
		});
	};

	const stop = (): Promise<void> => {
		if (server.exitCode !== null || server.signalCode !== null) {
			return Promise.resolve();
		}
		stopping = true;
		return new Promise((resolveStop) => {
			const timeout = setTimeout(() => {
				server.kill();
				resolveStop();
			}, 2_000);
			server.once('exit', () => {
				clearTimeout(timeout);
				resolveStop();
			});
			server.stdin.end();
		});
	};

	return { send, stop, logPath };
}

async function waitForLog(logPath: string, text: string): Promise<string> {
	const deadline = Date.now() + 15_000;

	while (Date.now() < deadline) {
		try {
			const log = readFileSync(logPath, 'utf8');
			if (log.includes(text)) {
				return log;
			}
		} catch {
			// The server has not created the log file yet.
		}

		await new Promise((resolveWait) => setTimeout(resolveWait, 25));
	}

	let log = '<tsserver log was not created>';
	try {
		log = readFileSync(logPath, 'utf8');
	} catch {
		// Preserve the useful failure message when the server never created a log.
	}
	throw new Error(`Timed out waiting for ${JSON.stringify(text)} in tsserver log:\n${log}`);
}

describe('ts-plugin tsserver integration', () => {
	it('loads through tsserver and reports Lit diagnostics', async () => {
		const fixture = makeFixture();
		const tsServer = startTsServer(fixture.directory);

		try {
			const openResponse = await tsServer.send('open', {
				file: fixture.filePath,
				projectRootPath: fixture.directory,
			});
			expect(openResponse.success).toBe(true);
			const serverLog = await waitForLog(tsServer.logPath, 'Plugin validation succeeded');

			const diagnosticsResponse = await tsServer.send('semanticDiagnosticsSync', {
				file: fixture.filePath,
			});
			expect(diagnosticsResponse.success).toBe(true);

			const diagnostics = (diagnosticsResponse.body as TsServerDiagnostics) ?? [];
			expect(diagnostics, serverLog).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						text: expect.stringContaining('Unknown tag <s-definitely-missing>'),
						source: 'litlupe(no-unknown-tag-name)',
					}),
				]),
			);
		} finally {
			await tsServer.stop();
			rmSync(fixture.directory, { recursive: true, force: true });
		}
	});
});
