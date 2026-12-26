import { createHash } from 'node:crypto';
import {
	closeSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	writeFileSync,
	writeSync,
} from 'node:fs';
import path from 'node:path';
import { constants, performance, PerformanceObserver } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { isMainThread, threadId } from 'node:worker_threads';

import type { LitCompilerOperation } from './compiler-interface.js';

export type TraceEventPhase = 'X' | 'B' | 'E' | 'i' | 's' | 'f' | 'C' | 'M';

export interface TraceEvent {
	name: string;
	cat: string;
	ph: TraceEventPhase;
	ts: number;
	dur?: number;
	pid: number;
	tid: number;
	id?: string | number;
	bp?: 'e';
	s?: 'g' | 'p' | 't';
	args?: Record<string, unknown>;
}

export interface MethodStats {
	calls: number;
	totalMs: number;
	maxMs: number;
}

export interface PerfTracerConfigUpdate {
	dir?: string;
	rollingWindowMs?: number;
	rootDir?: string;
	hashPaths?: boolean;
}

export interface PerfTracerOptions extends PerfTracerConfigUpdate {
	shardName?: string;
	maxRollingEvents?: number;
	flushThreshold?: number;
	flushIntervalMs?: number;
	slowCompilerRpcMs?: number;
	slowFileAnalysisMs?: number;
	observeRuntime?: boolean;
	extraCounters?: () => Record<string, number>;
}

export interface MergeTraceResult {
	outFile: string;
	eventCount: number;
	malformedLines: number;
	shardCount: number;
}

export class MethodAggregator {
	private readonly stats = new Map<string, MethodStats>();

	record(name: string, durationMs: number): void {
		const existing = this.stats.get(name);
		if (existing == null) {
			this.stats.set(name, { calls: 1, totalMs: durationMs, maxMs: durationMs });
			return;
		}
		existing.calls++;
		existing.totalMs += durationMs;
		if (durationMs > existing.maxMs) {
			existing.maxMs = durationMs;
		}
	}

	snapshot(): Record<string, MethodStats> {
		const result: Record<string, MethodStats> = {};
		for (const [name, entry] of this.stats) {
			result[name] = {
				calls: entry.calls,
				totalMs: roundMs(entry.totalMs),
				maxMs: roundMs(entry.maxMs),
			};
		}
		return result;
	}

	reset(): void {
		this.stats.clear();
	}

	get size(): number {
		return this.stats.size;
	}
}

class RollingEventRing {
	private buffer: Array<TraceEvent | undefined> = [];
	private head = 0;
	private count = 0;

	constructor(private readonly capacity: number) {}

	push(event: TraceEvent): void {
		if (this.capacity <= 0) {
			return;
		}
		if (this.count < this.capacity) {
			const tail = (this.head + this.count) % this.capacity;
			this.buffer[tail] = event;
			this.count++;
			return;
		}
		this.buffer[this.head] = event;
		this.head = (this.head + 1) % this.capacity;
	}

	snapshotSince(cutoffUs: number): TraceEvent[] {
		const result: TraceEvent[] = [];
		for (let i = 0; i < this.count; i++) {
			const item = this.buffer[(this.head + i) % this.capacity];
			if (item && item.ts >= cutoffUs) {
				result.push(item);
			}
		}
		return result;
	}

	clear(): void {
		this.buffer = [];
		this.head = 0;
		this.count = 0;
	}
}

export function traceNowUs(): number {
	return Math.round((performance.timeOrigin + performance.now()) * 1000);
}

export function sanitizeTracePath(filePath: string, rootDir?: string, hashPaths = false): string {
	let normalized = filePath;
	if (normalized.startsWith('file://')) {
		try {
			normalized = fileURLToPath(normalized);
		} catch {
			// Keep original string if URI cannot be decoded.
		}
	}
	const display = formatRelativePath(normalized, rootDir);
	if (!hashPaths) {
		return display;
	}
	const ext = path.extname(display);
	const digest = createHash('sha256').update(normalized).digest('hex').slice(0, 12);
	return `h:${digest}${ext}`;
}

function formatRelativePath(filePath: string, rootDir?: string): string {
	if (rootDir) {
		const relative = path.relative(rootDir, filePath).replaceAll('\\', '/');
		if (relative === '') {
			return '.';
		}
		if (!relative.startsWith('../') && relative !== '..' && !path.isAbsolute(relative)) {
			return relative;
		}
		return `<external>/${path.basename(filePath)}`;
	}
	return path.basename(filePath) || filePath;
}

function roundMs(ms: number): number {
	return Math.round(ms * 1000) / 1000;
}

function gcKindName(kind: number | undefined): string {
	switch (kind) {
		case constants.NODE_PERFORMANCE_GC_MINOR:
			return 'gc.minor';
		case constants.NODE_PERFORMANCE_GC_MAJOR:
			return 'gc.major';
		case constants.NODE_PERFORMANCE_GC_INCREMENTAL:
			return 'gc.incremental';
		case constants.NODE_PERFORMANCE_GC_WEAKCB:
			return 'gc.weakcb';
		default:
			return 'gc.other';
	}
}

export class PerfTracer {
	private readonly pid = process.pid;
	private readonly tid = isMainThread ? 0 : threadId;
	private readonly shardName: string;
	private rootDir: string | undefined;
	private hashPaths: boolean;
	private readonly flushThreshold: number;
	private readonly flushIntervalMs: number;
	private readonly observeRuntime: boolean;
	private readonly extraCounters: (() => Record<string, number>) | undefined;
	readonly slowCompilerRpcMs: number;
	readonly slowFileAnalysisMs: number;

	private fd: number | undefined;
	private recordingDir: string | undefined;
	private readonly pendingLines: string[] = [];
	private flushTimer: ReturnType<typeof setInterval> | undefined;

	private rollingWindowMs: number | undefined;
	private readonly rollingRing: RollingEventRing;
	private readonly metadataEvents: TraceEvent[] = [];

	private gcObserver: PerformanceObserver | undefined;
	private resourceTimer: ReturnType<typeof setInterval> | undefined;

	private readonly ruleAggregator = new MethodAggregator();
	private readonly compilerRpcAggregator = new MethodAggregator();
	private inJobScope = false;

	constructor(options: PerfTracerOptions = {}) {
		this.shardName = options.shardName ?? (isMainThread ? 'main' : `worker-${threadId}`);
		this.rootDir = options.rootDir;
		this.hashPaths = options.hashPaths ?? process.env.LITLUPE_TRACE_HASH_PATHS === '1';
		this.flushThreshold = options.flushThreshold ?? 64;
		this.flushIntervalMs = options.flushIntervalMs ?? 250;
		this.slowCompilerRpcMs = options.slowCompilerRpcMs ?? 1;
		this.slowFileAnalysisMs = options.slowFileAnalysisMs ?? 2;
		this.observeRuntime = options.observeRuntime ?? false;
		this.extraCounters = options.extraCounters;
		this.rollingRing = new RollingEventRing(options.maxRollingEvents ?? 100_000);
		this.configure(options);
	}

	get isRecording(): boolean {
		return this.fd != null;
	}

	get isRolling(): boolean {
		return this.rollingWindowMs != null && this.rollingWindowMs > 0;
	}

	get isActive(): boolean {
		return this.isRecording || this.isRolling;
	}

	setRootDir(rootDir: string | undefined): void {
		this.rootDir = rootDir;
	}

	setHashPaths(enabled: boolean): void {
		this.hashPaths = enabled;
	}

	configure(config: PerfTracerConfigUpdate): void {
		if (config.rootDir !== undefined) {
			this.rootDir = config.rootDir;
		}
		if (config.hashPaths !== undefined) {
			this.hashPaths = config.hashPaths;
		}
		if (config.dir) {
			this.startFileRecording(config.dir);
		} else if ('dir' in config) {
			this.stopFileRecording();
		}
		if ('rollingWindowMs' in config) {
			this.setRolling(
				config.rollingWindowMs != null && config.rollingWindowMs > 0,
				config.rollingWindowMs ?? 60_000,
			);
		}
		this.syncRuntimeObservers();
	}

	nowUs(): number {
		return traceNowUs();
	}

	sanitizePath(filePath: string): string {
		return sanitizeTracePath(filePath, this.rootDir, this.hashPaths);
	}

	startFileRecording(dir: string): void {
		if (this.recordingDir === dir && this.fd != null) {
			return;
		}
		this.stopFileRecording();
		mkdirSync(dir, { recursive: true });
		const filePath = path.join(dir, `${this.shardName}.ndjson`);
		this.fd = openSync(filePath, 'a');
		this.recordingDir = dir;
		for (const event of this.metadataEvents) {
			this.enqueueLine(event);
		}
		this.flush();
		this.flushTimer = setInterval(() => this.flush(), this.flushIntervalMs);
		this.flushTimer.unref();
		this.syncRuntimeObservers();
	}

	stopFileRecording(): void {
		if (this.flushTimer != null) {
			clearInterval(this.flushTimer);
			this.flushTimer = undefined;
		}
		this.flush();
		if (this.fd != null) {
			try {
				closeSync(this.fd);
			} finally {
				this.fd = undefined;
				this.recordingDir = undefined;
			}
		}
		this.syncRuntimeObservers();
	}

	setRolling(enabled: boolean, windowMs = 60_000): void {
		if (enabled && windowMs > 0) {
			this.rollingWindowMs = windowMs;
		} else {
			this.rollingWindowMs = undefined;
			this.rollingRing.clear();
		}
		this.syncRuntimeObservers();
	}

	dumpRollingToDir(dir: string): number {
		mkdirSync(dir, { recursive: true });
		const cutoffUs = this.rollingWindowMs != null ? traceNowUs() - this.rollingWindowMs * 1000 : 0;
		const events = this.rollingRing.snapshotSince(cutoffUs);
		const filePath = path.join(dir, `${this.shardName}.ndjson`);
		const lines: string[] = [];
		for (const event of this.metadataEvents) {
			lines.push(JSON.stringify(event));
		}
		for (const event of events) {
			lines.push(JSON.stringify(event));
		}
		if (lines.length > 0) {
			writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
		}
		return events.length;
	}

	emit(event: Omit<TraceEvent, 'pid' | 'tid' | 'ts'> & { ts?: number }): void {
		if (!this.isActive && event.ph !== 'M') {
			return;
		}
		const full: TraceEvent = {
			...event,
			ts: event.ts ?? traceNowUs(),
			pid: this.pid,
			tid: this.tid,
		};
		if (full.ph === 'M') {
			this.recordMetadataEvent(full);
		}
		if (this.fd != null) {
			this.enqueueLine(full);
		}
		if (this.isRolling && full.ph !== 'M') {
			this.rollingRing.push(full);
		}
	}

	complete(
		name: string,
		cat: string,
		startUs: number,
		args?: Record<string, unknown>,
		endUs = traceNowUs(),
	): number {
		const durUs = Math.max(0, endUs - startUs);
		this.emit({ name, cat, ph: 'X', ts: startUs, dur: durUs, args });
		return durUs / 1000;
	}

	span<T>(name: string, cat: string, fn: () => T, args?: Record<string, unknown>): T {
		if (!this.isActive) {
			return fn();
		}
		const startUs = traceNowUs();
		try {
			return fn();
		} finally {
			this.complete(name, cat, startUs, args);
		}
	}

	instant(
		name: string,
		cat: string,
		args?: Record<string, unknown>,
		scope: 'g' | 'p' | 't' = 't',
	): void {
		this.emit({ name, cat, ph: 'i', s: scope, args });
	}

	counter(name: string, cat: string, values: Record<string, number>): void {
		this.emit({ name, cat, ph: 'C', args: values });
	}

	metadata(name: string, args: Record<string, unknown>): void {
		this.emit({ name, cat: '__metadata', ph: 'M', ts: 0, args });
	}

	flowStart(name: string, cat: string, id: string | number, args?: Record<string, unknown>): void {
		this.emit({ name, cat, ph: 's', id, args });
	}

	flowEnd(name: string, cat: string, id: string | number, args?: Record<string, unknown>): void {
		this.emit({ name, cat, ph: 'f', id, bp: 'e', args });
	}

	beginJobScope(): void {
		this.ruleAggregator.reset();
		this.compilerRpcAggregator.reset();
		this.inJobScope = true;
	}

	recordRuleTiming(ruleId: string, durationMs: number): void {
		if (!this.inJobScope) {
			return;
		}
		this.ruleAggregator.record(ruleId, durationMs);
	}

	recordCompilerRpc(method: string, durationMs: number, startPerfMs?: number): void {
		if (this.inJobScope) {
			this.compilerRpcAggregator.record(method, durationMs);
		}
		if (durationMs >= this.slowCompilerRpcMs && this.isActive) {
			const durUs = Math.round(durationMs * 1000);
			const ts =
				startPerfMs != null
					? Math.round((performance.timeOrigin + startPerfMs) * 1000)
					: Math.max(0, traceNowUs() - durUs);
			this.emit({
				name: `compiler.${method}`,
				cat: 'compiler.rpc',
				ph: 'X',
				ts,
				dur: durUs,
			});
		}
	}

	endJobScope(): {
		rules: Record<string, MethodStats>;
		compilerRpc: Record<string, MethodStats>;
	} {
		const rules = this.ruleAggregator.snapshot();
		const compilerRpc = this.compilerRpcAggregator.snapshot();
		this.ruleAggregator.reset();
		this.compilerRpcAggregator.reset();
		this.inJobScope = false;
		return { rules, compilerRpc };
	}

	startGcObserver(): void {
		if (this.gcObserver != null) {
			return;
		}
		try {
			const observer = new PerformanceObserver((list) => {
				if (!this.isActive) {
					return;
				}
				for (const entry of list.getEntries()) {
					const detail = (entry as { detail?: { kind?: number } }).detail;
					const startUs = Math.round((performance.timeOrigin + entry.startTime) * 1000);
					const durUs = Math.max(0, Math.round(entry.duration * 1000));
					this.emit({
						name: gcKindName(detail?.kind),
						cat: 'v8.gc',
						ph: 'X',
						ts: startUs,
						dur: durUs,
					});
				}
			});
			observer.observe({ entryTypes: ['gc'] });
			this.gcObserver = observer;
		} catch {
			// Ignore if GC observation is unavailable in this runtime.
		}
	}

	stopGcObserver(): void {
		this.gcObserver?.disconnect();
		this.gcObserver = undefined;
	}

	startResourceSampler(intervalMs = 1000, extraCounters?: () => Record<string, number>): void {
		if (this.resourceTimer != null) {
			return;
		}
		const sample = () => {
			if (!this.isActive) {
				return;
			}
			const usage = process.memoryUsage();
			this.counter('process.memory', 'runtime', {
				heapUsedMb: roundMs(usage.heapUsed / (1024 * 1024)),
				rssMb: roundMs(usage.rss / (1024 * 1024)),
			});
			if (extraCounters != null) {
				const extra = extraCounters();
				if (Object.keys(extra).length > 0) {
					this.counter('scheduler.queue', 'scheduler', extra);
				}
			}
		};
		sample();
		this.resourceTimer = setInterval(sample, intervalMs);
		this.resourceTimer.unref();
	}

	stopResourceSampler(): void {
		if (this.resourceTimer != null) {
			clearInterval(this.resourceTimer);
			this.resourceTimer = undefined;
		}
	}

	flush(): void {
		if (this.fd == null || this.pendingLines.length === 0) {
			return;
		}
		const chunk = `${this.pendingLines.join('\n')}\n`;
		this.pendingLines.length = 0;
		try {
			writeSync(this.fd, chunk);
		} catch {
			// Never crash analysis if trace disk writes fail.
		}
	}

	dispose(): void {
		this.stopResourceSampler();
		this.stopGcObserver();
		this.stopFileRecording();
		this.rollingRing.clear();
	}

	private syncRuntimeObservers(): void {
		if (!this.observeRuntime) {
			return;
		}
		if (this.isActive) {
			this.startGcObserver();
			this.startResourceSampler(1000, this.extraCounters);
		} else {
			this.stopGcObserver();
			this.stopResourceSampler();
		}
	}

	private recordMetadataEvent(event: TraceEvent): void {
		const idx = this.metadataEvents.findIndex(
			(existing) => existing.name === event.name && existing.tid === event.tid,
		);
		if (idx >= 0) {
			this.metadataEvents[idx] = event;
		} else {
			this.metadataEvents.push(event);
		}
	}

	private enqueueLine(event: TraceEvent): void {
		this.pendingLines.push(JSON.stringify(event));
		if (this.pendingLines.length >= this.flushThreshold) {
			this.flush();
		}
	}
}

// Explicit allowlist of semantic/RPC compiler boundary methods on LitCompilerOperation.
// Checked against keyof LitCompilerOperation so typos fail at compile time.
const COMPILER_RPC_METHODS = [
	'sourceFile',
	'sourceFiles',
	'sourceFileNames',
	'resolveModule',
	'symbolAt',
	'aliasedSymbol',
	'symbolInfo',
	'declarations',
	'exports',
	'resolveName',
	'importSpecifier',
	'typeAt',
	'typeOfSymbol',
	'typeFromTypeNode',
	'typeFromSpec',
	'typeInfo',
	'typeText',
	'typeArguments',
	'constituents',
	'constraint',
	'nonNullable',
	'properties',
	'property',
	'signatures',
	'signatureAt',
	'signatureInfo',
	'isAssignableTo',
	'substitute',
	'unionTypes',
	'directiveValue',
	'withoutSymbols',
	'withoutNothing',
	'withoutUndefined',
	'isEventListener',
	'usesVerbatimModuleSyntax',
	'usesExplicitImportExtensions',
	'decoratorSettings',
] as const satisfies readonly (keyof LitCompilerOperation)[];

const TRACED_OPERATION = Symbol('litlupeTracedOperation');

export function wrapCompilerOperation(
	operation: LitCompilerOperation,
	tracer: PerfTracer,
): LitCompilerOperation {
	const record = operation as unknown as Record<string | symbol, unknown>;
	if (record[TRACED_OPERATION]) {
		return operation;
	}
	record[TRACED_OPERATION] = true;
	let depth = 0;
	for (const prop of COMPILER_RPC_METHODS) {
		const value = record[prop];
		if (typeof value !== 'function') {
			continue;
		}
		record[prop] = (...args: unknown[]) => {
			if (depth > 0) {
				return (value as (...a: unknown[]) => unknown).apply(operation, args);
			}
			depth++;
			const startMs = performance.now();
			try {
				return (value as (...a: unknown[]) => unknown).apply(operation, args);
			} finally {
				depth--;
				tracer.recordCompilerRpc(prop, performance.now() - startMs, startMs);
			}
		};
	}
	return operation;
}

function parseTraceLine(line: string): TraceEvent | undefined {
	try {
		const parsed = JSON.parse(line) as TraceEvent;
		return parsed && typeof parsed.name === 'string' && typeof parsed.ph === 'string'
			? parsed
			: undefined;
	} catch {
		return undefined;
	}
}

function readShardEvents(filePath: string, metadata: TraceEvent[], events: TraceEvent[]): number {
	let malformed = 0;
	const content = readFileSync(filePath, 'utf8');
	for (const line of content.split('\n')) {
		if (line.trim() === '') {
			continue;
		}
		const parsed = parseTraceLine(line);
		if (!parsed) {
			malformed++;
		} else if (parsed.ph === 'M') {
			metadata.push(parsed);
		} else {
			events.push(parsed);
		}
	}
	return malformed;
}

function writeMergedTraceFile(outFile: string, traceEvents: readonly TraceEvent[]): void {
	const fd = openSync(outFile, 'w');
	try {
		writeSync(fd, '{"displayTimeUnit":"ms","traceEvents":[');
		const batchSize = 512;
		for (let i = 0; i < traceEvents.length; i += batchSize) {
			const end = Math.min(traceEvents.length, i + batchSize);
			let chunk = '';
			for (let j = i; j < end; j++) {
				if (j > 0) {
					chunk += ',';
				}
				chunk += JSON.stringify(traceEvents[j]);
			}
			writeSync(fd, chunk);
		}
		writeSync(fd, ']}');
	} finally {
		closeSync(fd);
	}
}

export function mergeTraceShards(
	dir: string,
	outFile = path.join(dir, 'trace.json'),
): MergeTraceResult {
	const files = readdirSync(dir)
		.filter((name) => name.endsWith('.ndjson'))
		.sort();
	const metadata: TraceEvent[] = [];
	const events: TraceEvent[] = [];
	let malformedLines = 0;
	for (const file of files) {
		malformedLines += readShardEvents(path.join(dir, file), metadata, events);
	}
	events.sort((a, b) => a.ts - b.ts);
	const traceEvents = [...metadata, ...events];
	writeMergedTraceFile(outFile, traceEvents);
	return {
		outFile,
		eventCount: traceEvents.length,
		malformedLines,
		shardCount: files.length,
	};
}
