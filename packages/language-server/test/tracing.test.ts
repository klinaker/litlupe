import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';

import { summarizeTrace } from '../scripts/summarize-trace.mjs';
import { startStdioClient } from './stdio-client.js';

function createTempProject() {
	const dir = mkdtempSync(path.join(tmpdir(), 'lit-server-trace-'));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(
		path.join(dir, 'tsconfig.json'),
		JSON.stringify({ compilerOptions: { target: 'esnext', module: 'esnext', strict: true } }),
	);
	const file = path.join(dir, 'app.ts');
	const secretText = 'SUPER_SECRET_TEMPLATE_TOKEN_12345';
	const text = `declare function html(strings: TemplateStringsArray, ...values: unknown[]): unknown;\nexport const view = html\`<div .badProp=\${"${secretText}"}></div>\`;\n`;
	writeFileSync(file, text);
	return { dir, file, uri: pathToFileURL(file).href, text, secretText };
}

it('records crash-safe NDJSON shards under LITLUPE_TRACE and summarizes them', async () => {
	const { dir, uri, text, secretText } = createTempProject();
	const traceDir = mkdtempSync(path.join(tmpdir(), 'lit-trace-stage1-'));
	onTestFinished(() => rmSync(traceDir, { recursive: true, force: true }));

	const session = startStdioClient({ env: { ...process.env, LITLUPE_TRACE: traceDir } });
	onTestFinished(() => session.dispose());

	await session.client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(dir).href,
		capabilities: {},
		initializationOptions: { strict: true, logging: 'off' },
	});
	await session.client.sendNotification('initialized', {});

	const firstDiag = session.nextDiagnostics(uri);
	await session.client.sendNotification('textDocument/didOpen', {
		textDocument: { uri, languageId: 'typescript', version: 1, text },
	});
	const diag = await firstDiag;
	expect(diag.diagnostics.length).toBeGreaterThan(0);

	await session.client.sendRequest('textDocument/hover', {
		textDocument: { uri },
		position: { line: 1, character: 26 },
	});

	await session.shutdown();

	expect(existsSync(path.join(traceDir, 'main.ndjson'))).toBe(true);
	const report = summarizeTrace(traceDir);
	expect(report.shardCount).toBeGreaterThanOrEqual(2);
	expect(report.malformedLines).toBe(0);
	expect(report.eventCount).toBeGreaterThan(10);
	expect(report.backends).toContain('typescript71');
	expect(report.nativeChildPids.length).toBeGreaterThanOrEqual(1);
	expect(report.operations.diagnostics.count).toBeGreaterThanOrEqual(1);
	expect(report.operations.hover.count).toBeGreaterThanOrEqual(1);
	expect(report.operations['lsp.hover'].count).toBeGreaterThanOrEqual(1);
	expect(report.operations['lsp.editToDiagnostics'].count).toBeGreaterThanOrEqual(1);
	expect(report.topRules.length).toBeGreaterThan(0);
	expect(report.topCompilerRpc.length).toBeGreaterThan(0);

	const rawTrace = readFileSync(report.traceFile, 'utf8');
	expect(rawTrace).not.toContain(secretText);
	expect(rawTrace).toContain('"ph":"s"');
	expect(rawTrace).toContain('"ph":"f"');
	expect(rawTrace).toContain('sync.compiler.snapshotUpdate');
	expect(rawTrace).toContain('updateComponents.collectComponentChanges');
});

it('supports live Stage 2 start/stop and rolling-buffer dump via litlupe/tracing without restart', async () => {
	const { dir, uri, text } = createTempProject();
	const recordDir = mkdtempSync(path.join(tmpdir(), 'lit-trace-live-rec-'));
	const dumpDir = mkdtempSync(path.join(tmpdir(), 'lit-trace-live-dump-'));
	onTestFinished(() => {
		rmSync(recordDir, { recursive: true, force: true });
		rmSync(dumpDir, { recursive: true, force: true });
	});

	const session = startStdioClient();
	onTestFinished(() => session.dispose());

	type TracingStatus = {
		action: string;
		active: boolean;
		rolling: boolean;
		traceFile?: string;
		eventCount?: number;
		error?: string;
	};

	let waitStatus: ((s: TracingStatus) => void) | undefined;
	session.client.onNotification('litlupe/tracingStatus', (status: TracingStatus) => {
		if (waitStatus) {
			const resolve = waitStatus;
			waitStatus = undefined;
			resolve(status);
		}
	});
	const nextStatus = () =>
		new Promise<TracingStatus>((resolve) => {
			waitStatus = resolve;
		});

	await session.client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(dir).href,
		capabilities: {},
		initializationOptions: { strict: true, logging: 'off' },
	});
	await session.client.sendNotification('initialized', {});

	const firstDiag = session.nextDiagnostics(uri);
	await session.client.sendNotification('textDocument/didOpen', {
		textDocument: { uri, languageId: 'typescript', version: 1, text },
	});
	await firstDiag;

	// 1. Live start with hashPaths -> hover -> stop
	const startedPromise = nextStatus();
	await session.client.sendNotification('litlupe/tracing', {
		action: 'start',
		dir: recordDir,
		hashPaths: true,
	});
	const started = await startedPromise;
	expect(started.active).toBe(true);
	expect(started.error).toBeUndefined();

	await session.client.sendRequest('textDocument/hover', {
		textDocument: { uri },
		position: { line: 1, character: 26 },
	});

	const stoppedPromise = nextStatus();
	await session.client.sendNotification('litlupe/tracing', { action: 'stop' });
	const stopped = await stoppedPromise;
	expect(stopped.active).toBe(false);
	expect(stopped.traceFile).toBe(path.join(recordDir, 'trace.json'));
	expect(stopped.eventCount).toBeGreaterThan(0);
	expect(existsSync(stopped.traceFile!)).toBe(true);
	const hashedTrace = readFileSync(stopped.traceFile!, 'utf8');
	expect(hashedTrace).toMatch(/"file":"h:[0-9a-f]{12}\.ts"/);

	// 2. Enable rolling buffer -> hover -> dump
	const rollingPromise = nextStatus();
	await session.client.sendNotification('litlupe/tracing', {
		action: 'rolling',
		enabled: true,
		windowMs: 60_000,
	});
	const rollingStatus = await rollingPromise;
	expect(rollingStatus.rolling).toBe(true);

	await session.client.sendRequest('textDocument/hover', {
		textDocument: { uri },
		position: { line: 1, character: 26 },
	});

	const dumpedPromise = nextStatus();
	await session.client.sendNotification('litlupe/tracing', { action: 'dump', dir: dumpDir });
	const dumped = await dumpedPromise;
	expect(dumped.traceFile).toBe(path.join(dumpDir, 'trace.json'));
	expect(dumped.eventCount).toBeGreaterThan(0);
	expect(existsSync(dumped.traceFile!)).toBe(true);

	// 3. Invalid dump target reports error cleanly without crashing worker
	const invalidTarget = path.join(dir, 'not-a-directory');
	writeFileSync(invalidTarget, 'file');
	const failedDumpPromise = nextStatus();
	await session.client.sendNotification('litlupe/tracing', { action: 'dump', dir: invalidTarget });
	const failedDump = await failedDumpPromise;
	expect(failedDump.error).toBeTruthy();

	const hoverAfterError = await session.client.sendRequest('textDocument/hover', {
		textDocument: { uri },
		position: { line: 1, character: 26 },
	});
	expect(hoverAfterError).not.toBeUndefined();

	await session.shutdown();
});

it('summarizes CLI traces including cli.diagnostics operations, rules, and compiler RPCs', () => {
	const traceDir = mkdtempSync(path.join(tmpdir(), 'lit-trace-cli-summary-'));
	onTestFinished(() => rmSync(traceDir, { recursive: true, force: true }));
	const shard = path.join(traceDir, 'main.ndjson');
	writeFileSync(
		shard,
		`${JSON.stringify({
			name: 'updateComponents.collectComponentChanges',
			cat: 'analyzer',
			ph: 'X',
			ts: 1000,
			dur: 2000,
			pid: 1,
			tid: 0,
		})}\n${JSON.stringify({
			name: 'cli.diagnostics',
			cat: 'cli',
			ph: 'X',
			ts: 1000,
			dur: 10000,
			pid: 1,
			tid: 0,
			args: {
				file: 'app.ts',
				diagnosticCount: 1,
				rules: { 'no-unknown-property': { calls: 3, totalMs: 4.5, maxMs: 2.1 } },
				compilerRpc: { typeAt: { calls: 5, totalMs: 3.2, maxMs: 1.1 } },
			},
		})}\n`,
		'utf8',
	);
	const report = summarizeTrace(traceDir);
	expect(report.operations['cli.diagnostics'].count).toBe(1);
	expect(report.topRules[0]).toEqual({
		name: 'no-unknown-property',
		calls: 3,
		totalMs: 4.5,
		maxMs: 2.1,
	});
	expect(report.topCompilerRpc[0]).toEqual({
		name: 'typeAt',
		calls: 5,
		totalMs: 3.2,
		maxMs: 1.1,
	});
	expect(report.phases[0]).toEqual({
		phase: 'updateComponents.collectComponentChanges',
		totalMs: 2,
		sharePct: 20,
	});
});
