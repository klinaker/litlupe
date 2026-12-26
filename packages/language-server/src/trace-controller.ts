import type { Worker } from 'node:worker_threads';

import { mergeTraceShards, PerfTracer } from '@litlupe/analyzer';
import os from 'node:os';
import path from 'node:path';

import type { TraceControlConfig, WorkerControl } from './worker-protocol.js';

export interface TracingNotificationParams {
	action: 'start' | 'stop' | 'dump' | 'rolling';
	dir?: string;
	enabled?: boolean;
	windowMs?: number;
	hashPaths?: boolean;
}

export interface TracingStatusNotification {
	action: 'start' | 'stop' | 'dump' | 'rolling' | 'status';
	active: boolean;
	rolling: boolean;
	dir?: string;
	traceFile?: string;
	eventCount?: number;
	error?: string;
}

interface PendingAck {
	worker: Worker;
	resolve: (error?: string) => void;
}

const DEFAULT_ROLLING_WINDOW_MS = 60_000;
const ACK_TIMEOUT_MS = 15_000;

export class TraceController {
	readonly tracer: PerfTracer;
	private readonly workers = new Set<Worker>();
	private readonly editTimestamps = new Map<string, { version: number; startUs: number }>();
	private readonly pendingAcks = new Map<number, PendingAck>();
	private nextAckId = 1;
	private controlChain: Promise<unknown> = Promise.resolve();
	private rootDir: string | undefined;
	private hashPaths: boolean;
	private recordingDir: string | undefined;
	private rollingWindowMs: number | undefined;

	constructor(getQueueDepth: () => number) {
		const envDir = process.env.LITLUPE_TRACE?.trim() || undefined;
		const envRolling = process.env.LITLUPE_TRACE_ROLLING === '1';
		this.hashPaths = process.env.LITLUPE_TRACE_HASH_PATHS === '1';
		this.recordingDir = envDir;
		this.rollingWindowMs = envRolling ? DEFAULT_ROLLING_WINDOW_MS : undefined;
		this.tracer = new PerfTracer({
			dir: this.recordingDir,
			rollingWindowMs: this.rollingWindowMs,
			hashPaths: this.hashPaths,
			observeRuntime: true,
			extraCounters: () => ({ queueDepth: getQueueDepth() }),
		});
		this.tracer.metadata('process_name', { name: 'litlupe-lsp' });
		this.tracer.metadata('thread_name', { name: 'main' });
	}

	get activeTracer(): PerfTracer | undefined {
		return this.tracer.isActive ? this.tracer : undefined;
	}

	currentStatus(): TracingStatusNotification {
		return {
			action: 'status',
			active: this.tracer.isRecording,
			rolling: this.tracer.isRolling,
			dir: this.recordingDir,
		};
	}

	setRootDir(rootDir: string | undefined): void {
		this.rootDir = rootDir;
		this.tracer.setRootDir(rootDir);
		if (this.workers.size > 0) {
			this.broadcastConfigure();
		}
	}

	workerTraceConfig(): TraceControlConfig {
		return {
			dir: this.recordingDir,
			rollingWindowMs: this.rollingWindowMs,
			rootDir: this.rootDir,
			hashPaths: this.hashPaths,
		};
	}

	registerWorker(worker: Worker): void {
		this.workers.add(worker);
	}

	unregisterWorker(worker: Worker): void {
		this.workers.delete(worker);
		for (const [id, entry] of this.pendingAcks) {
			if (entry.worker === worker) {
				this.pendingAcks.delete(id);
				entry.resolve();
			}
		}
	}

	handleWorkerTraceAck(requestId: number, error?: string): void {
		const entry = this.pendingAcks.get(requestId);
		if (entry) {
			this.pendingAcks.delete(requestId);
			entry.resolve(error);
		}
	}

	recordEdit(uri: string, version: number): void {
		const tracer = this.activeTracer;
		if (!tracer) {
			return;
		}
		this.editTimestamps.set(uri, { version, startUs: tracer.nowUs() });
	}

	clearEdit(uri: string): void {
		this.editTimestamps.delete(uri);
	}

	recordDiagnosticsPublished(uri: string, version: number | undefined, count: number): void {
		const tracer = this.activeTracer;
		if (!tracer || version == null) {
			return;
		}
		const tracked = this.editTimestamps.get(uri);
		if (tracked == null || tracked.version !== version) {
			return;
		}
		this.editTimestamps.delete(uri);
		tracer.complete('lsp.editToDiagnostics', 'lsp', tracked.startUs, {
			file: tracer.sanitizePath(uri),
			documentVersion: version,
			diagnosticCount: count,
		});
	}

	handleNotification(params: TracingNotificationParams): Promise<TracingStatusNotification> {
		const next = this.controlChain.then(() => this.executeNotification(params));
		this.controlChain = next.catch(() => {});
		return next;
	}

	dispose(): void {
		this.tracer.dispose();
		this.workers.clear();
		this.editTimestamps.clear();
		for (const entry of this.pendingAcks.values()) {
			entry.resolve();
		}
		this.pendingAcks.clear();
	}

	private async executeNotification(
		params: TracingNotificationParams,
	): Promise<TracingStatusNotification> {
		try {
			if (params.hashPaths !== undefined) {
				this.hashPaths = params.hashPaths;
				this.tracer.setHashPaths(params.hashPaths);
			}
			switch (params.action) {
				case 'start':
					return this.startRecording(params.dir);
				case 'stop':
					return await this.stopRecording();
				case 'rolling':
					return this.configureRolling(params.enabled ?? true, params.windowMs);
				case 'dump':
					return await this.dumpRolling(params.dir);
			}
		} catch (error) {
			return {
				action: params.action,
				active: this.tracer.isRecording,
				rolling: this.tracer.isRolling,
				dir: this.recordingDir,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	}

	private startRecording(requestedDir?: string): TracingStatusNotification {
		const dir = requestedDir?.trim() || defaultTraceDir('recording');
		this.recordingDir = dir;
		this.tracer.configure(this.workerTraceConfig());
		this.broadcastConfigure();
		return {
			action: 'start',
			active: true,
			rolling: this.tracer.isRolling,
			dir,
		};
	}

	private async stopRecording(): Promise<TracingStatusNotification> {
		const dir = this.recordingDir;
		this.recordingDir = undefined;
		this.tracer.configure(this.workerTraceConfig());
		this.clearStaleEditsIfInactive();
		const workerError = await this.broadcastConfigureAndWait();
		if (!dir) {
			return {
				action: 'stop',
				active: false,
				rolling: this.tracer.isRolling,
				error: workerError,
			};
		}
		const merged = mergeTraceShards(dir);
		return {
			action: 'stop',
			active: false,
			rolling: this.tracer.isRolling,
			dir,
			traceFile: merged.outFile,
			eventCount: merged.eventCount,
			error: workerError,
		};
	}

	private configureRolling(enabled: boolean, windowMs?: number): TracingStatusNotification {
		const effectiveWindow = windowMs && windowMs > 0 ? windowMs : DEFAULT_ROLLING_WINDOW_MS;
		this.rollingWindowMs = enabled ? effectiveWindow : undefined;
		this.tracer.configure(this.workerTraceConfig());
		this.clearStaleEditsIfInactive();
		this.broadcastConfigure();
		return {
			action: 'rolling',
			active: this.tracer.isRecording,
			rolling: this.tracer.isRolling,
			dir: this.recordingDir,
		};
	}

	private async dumpRolling(requestedDir?: string): Promise<TracingStatusNotification> {
		const dir = requestedDir?.trim() || defaultTraceDir('rolling');
		this.tracer.dumpRollingToDir(dir);
		const workerError = await this.broadcastToWorkers((requestId) => ({
			type: 'tracing',
			action: 'dump',
			dir,
			requestId,
		}));
		const merged = mergeTraceShards(dir);
		return {
			action: 'dump',
			active: this.tracer.isRecording,
			rolling: this.tracer.isRolling,
			dir,
			traceFile: merged.outFile,
			eventCount: merged.eventCount,
			error: workerError,
		};
	}

	private clearStaleEditsIfInactive(): void {
		if (!this.tracer.isActive) {
			this.editTimestamps.clear();
		}
	}

	private broadcastConfigure(): void {
		const message: WorkerControl = {
			type: 'tracing',
			action: 'configure',
			config: this.workerTraceConfig(),
		};
		for (const worker of this.workers) {
			try {
				worker.postMessage(message);
			} catch {
				// Ignore workers already closing.
			}
		}
	}

	private broadcastConfigureAndWait(): Promise<string | undefined> {
		const config = this.workerTraceConfig();
		return this.broadcastToWorkers((requestId) => ({
			type: 'tracing',
			action: 'configure',
			config,
			requestId,
		}));
	}

	private async broadcastToWorkers(
		build: (requestId: number) => WorkerControl,
	): Promise<string | undefined> {
		const waits = [...this.workers].map((worker) => this.awaitWorkerAck(worker, build));
		const errors = (await Promise.all(waits)).filter((err): err is string => Boolean(err));
		return errors.length > 0 ? errors.join('; ') : undefined;
	}

	private awaitWorkerAck(
		worker: Worker,
		build: (requestId: number) => WorkerControl,
	): Promise<string | undefined> {
		const requestId = this.nextAckId++;
		return new Promise<string | undefined>((resolve) => {
			const timer = setTimeout(() => {
				this.pendingAcks.delete(requestId);
				resolve('Timed out waiting for worker trace flush');
			}, ACK_TIMEOUT_MS);
			timer.unref();
			this.pendingAcks.set(requestId, {
				worker,
				resolve: (error) => {
					clearTimeout(timer);
					resolve(error);
				},
			});
			try {
				worker.postMessage(build(requestId));
			} catch {
				clearTimeout(timer);
				this.pendingAcks.delete(requestId);
				resolve(undefined);
			}
		});
	}
}

function defaultTraceDir(kind: string): string {
	const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
	return path.join(os.tmpdir(), `litlupe-trace-${kind}-${stamp}-${process.pid}`);
}
