import { spawnSync } from 'node:child_process';
import {
	appendFileSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import type { LitCompilerOperation } from '../lib/analyze/compiler-interface.js';

import {
	MethodAggregator,
	PerfTracer,
	mergeTraceShards,
	sanitizeTracePath,
	wrapCompilerOperation,
} from '../lib/analyze/perf-tracer.js';

function tempDir(prefix: string): string {
	const dir = mkdtempSync(path.join(tmpdir(), prefix));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

it('sanitizes project-relative, external, URI, and hashed paths without leaking absolutes', () => {
	const root = '/workspace/my-project';
	expect(sanitizeTracePath('/workspace/my-project/src/app.ts', root, false)).toBe('src/app.ts');
	expect(sanitizeTracePath('file:///workspace/my-project/src/app.ts', root, false)).toBe(
		'src/app.ts',
	);
	expect(sanitizeTracePath('/other/secret/lib.ts', root, false)).toBe('<external>/lib.ts');
	const hashed = sanitizeTracePath('/workspace/my-project/src/app.ts', root, true);
	expect(hashed).toMatch(/^h:[0-9a-f]{12}\.ts$/);
	expect(hashed).not.toContain('app');
});

it('streams NDJSON shards and merges them while skipping truncated crash lines', () => {
	const dir = tempDir('lit-trace-merge-');
	const tracer = new PerfTracer({ dir, shardName: 'main', rootDir: dir, flushThreshold: 1 });
	tracer.metadata('thread_name', { name: 'main' });
	const start = tracer.nowUs();
	tracer.complete('lsp.hover', 'lsp', start, { file: 'src/app.ts' }, start + 5_000);
	tracer.flowStart('job', 'flow', 7, { operation: 'hover' });
	tracer.dispose();

	const workerShard = path.join(dir, 'worker-1.ndjson');
	writeFileSync(
		workerShard,
		`${JSON.stringify({ name: 'thread_name', cat: '__metadata', ph: 'M', ts: 0, pid: 1, tid: 1, args: { name: 'worker:tsconfig.json' } })}\n` +
			`${JSON.stringify({ name: 'worker.job', cat: 'worker', ph: 'X', ts: start + 1_000, dur: 2_000, pid: 1, tid: 1 })}\n`,
		'utf8',
	);
	// Simulate an exit 137 crash leaving a truncated line at EOF.
	appendFileSync(workerShard, '{"name":"truncated","ph":"X"', 'utf8');

	const merged = mergeTraceShards(dir);
	expect(merged.shardCount).toBe(2);
	expect(merged.malformedLines).toBe(1);
	expect(merged.eventCount).toBe(5);
	const output = JSON.parse(readFileSync(merged.outFile, 'utf8'));
	expect(output.displayTimeUnit).toBe('ms');
	expect(output.traceEvents[0].ph).toBe('M');
	expect(output.traceEvents[1].ph).toBe('M');
	expect(output.traceEvents.slice(2).map((e: { name: string }) => e.name)).toEqual([
		'lsp.hover',
		'job',
		'worker.job',
	]);
});

it('aggregates real compiler RPC methods without double-counting nested calls or stacking wrappers', () => {
	const dir = tempDir('lit-trace-rpc-');
	const tracer = new PerfTracer({
		dir,
		shardName: 'worker-1',
		slowCompilerRpcMs: 5,
		flushThreshold: 1,
	});
	tracer.beginJobScope();
	const fakeOp = {
		symbolAt() {
			return 42;
		},
		typeAt() {
			// Internal self-call must not double-count symbolAt.
			this.symbolAt();
			const until = performance.now() + 8;
			while (performance.now() < until) {
				// Busy wait past slowCompilerRpcMs threshold.
			}
			return 'ok';
		},
	} as unknown as LitCompilerOperation & { symbolAt(): number; typeAt(): string };
	// Wrapping twice must be idempotent.
	const wrapped = wrapCompilerOperation(
		wrapCompilerOperation(fakeOp, tracer),
		tracer,
	) as typeof fakeOp;
	expect(wrapped.symbolAt()).toBe(42);
	expect(wrapped.symbolAt()).toBe(42);
	expect(wrapped.typeAt()).toBe('ok');
	const { compilerRpc } = tracer.endJobScope();
	tracer.dispose();

	expect(compilerRpc.symbolAt.calls).toBe(2);
	expect(compilerRpc.typeAt.calls).toBe(1);
	expect(compilerRpc.typeAt.totalMs).toBeGreaterThanOrEqual(5);

	const merged = mergeTraceShards(dir);
	const { traceEvents } = JSON.parse(readFileSync(merged.outFile, 'utf8'));
	expect(traceEvents.some((e: { name: string }) => e.name === 'compiler.typeAt')).toBe(true);
	expect(traceEvents.some((e: { name: string }) => e.name === 'compiler.symbolAt')).toBe(false);
});

it('maintains a bounded rolling ring buffer across wrap-around and dumps in order', () => {
	const dir = tempDir('lit-trace-rolling-');
	const tracer = new PerfTracer({
		shardName: 'main',
		rollingWindowMs: 60_000,
		maxRollingEvents: 3,
	});
	expect(tracer.isActive).toBe(true);
	expect(tracer.isRecording).toBe(false);
	expect(tracer.isRolling).toBe(true);
	tracer.metadata('thread_name', { name: 'main' });
	for (let i = 0; i < 10; i++) {
		tracer.instant(`ev.${i}`, 'test');
	}
	const count = tracer.dumpRollingToDir(dir);
	tracer.dispose();

	expect(count).toBe(3);
	const merged = mergeTraceShards(dir);
	const { traceEvents } = JSON.parse(readFileSync(merged.outFile, 'utf8'));
	expect(
		traceEvents.filter((e: { ph: string }) => e.ph === 'i').map((e: { name: string }) => e.name),
	).toEqual(['ev.7', 'ev.8', 'ev.9']);
});

it('tracks method call counts and max duration in MethodAggregator', () => {
	const agg = new MethodAggregator();
	agg.record('rule-a', 1.25);
	agg.record('rule-a', 3.5);
	agg.record('rule-b', 0.5);
	expect(agg.size).toBe(2);
	expect(agg.snapshot()).toEqual({
		'rule-a': { calls: 2, totalMs: 4.75, maxMs: 3.5 },
		'rule-b': { calls: 1, totalMs: 0.5, maxMs: 0.5 },
	});
	agg.reset();
	expect(agg.size).toBe(0);
});

it('writes crash-safe NDJSON shards from the CLI when LITLUPE_TRACE is set', () => {
	const projectDir = tempDir('lit-cli-trace-proj-');
	const traceDir = tempDir('lit-cli-trace-out-');
	writeFileSync(path.join(projectDir, 'tsconfig.json'), '{"compilerOptions":{"target":"esnext"}}');
	writeFileSync(
		path.join(projectDir, 'app.ts'),
		'export const view = html`<div .unknownProp=${true}></div>`;\n',
	);
	const result = spawnSync(
		process.execPath,
		[path.resolve('cli.js'), 'app.ts', '--strict', '--rules.no-unknown-property=error'],
		{
			cwd: projectDir,
			encoding: 'utf8',
			env: { ...process.env, LITLUPE_TRACE: traceDir },
		},
	);
	expect(result.status).toBe(1);
	expect(existsSync(path.join(traceDir, 'main.ndjson'))).toBe(true);
	const merged = mergeTraceShards(traceDir);
	const { traceEvents } = JSON.parse(readFileSync(merged.outFile, 'utf8'));
	expect(traceEvents.some((e: { name: string }) => e.name === 'cli.diagnostics')).toBe(true);
	expect(
		traceEvents.some(
			(e: { name: string }) => e.name === 'updateComponents.collectComponentChanges',
		),
	).toBe(true);
});
