import type { ProjectOptions } from '@litlupe/analyzer/config';
import type { FileEvent } from 'vscode-languageserver/node';

import type { CompilerBackendSetting } from './compiler-backend.js';
import type { DocumentSnapshot, Operation, Work, WorkerEvent } from './worker-protocol.js';

import {
	CompilerBackendFailure,
	compilerBackendSetting,
	fallbackReason,
} from './compiler-backend.js';

export class AnalysisCancelled extends Error {
	constructor(
		readonly code: number,
		message: string,
	) {
		super(message);
	}
}

export interface Transport {
	post(work: Work): void;
	dispose(): void | Promise<void>;
}

export type TransportFactory = (
	receive: (event: WorkerEvent) => void,
	failed: (error: Error) => void,
	compilerBackend: CompilerBackendSetting,
) => Transport;

interface Job {
	id: number;
	operation: Operation;
	uri: string;
	params: unknown;
	priority: number;
	due: number;
	queuedAt: number;
	resolve?: (value: unknown) => void;
	reject?: (error: Error) => void;
}

interface Running {
	job: Job;
	revision: number;
	cancellation: Int32Array;
	version?: number;
	repeat?: boolean;
	fileChanges: FileEvent[];
}

export interface SchedulerCallbacks {
	imports?(): DocumentSnapshot[];
	diagnostics(document: DocumentSnapshot, result: unknown): void;
	log(message: string): void;
	error(error: Error): void;
	idle(): void;
	fallback?(reason: string): void;
	paused?(reason: string): void;
}

const WORKER_FAILURE_WINDOW_MS = 120_000;
const BACKEND_FAILURE_WINDOW_MS = 300_000;

/** One queue and persistent analyzer per tsconfig; the queue never lives in a blocked worker. */
export class ProjectScheduler {
	private readonly documents = new Map<string, DocumentSnapshot>();
	private readonly editedDocuments = new Set<string>();
	private config: ProjectOptions = {};
	private fileChanges: FileEvent[] = [];
	private forcedTypeScript6 = false;
	private fallbackNotified = false;
	private transportGeneration = 0;
	private sent: DocumentSnapshot[] = [];
	private readonly disposals = new Set<Promise<void>>();
	private revision = 0;
	private nextId = 1;
	private pending: Job[] = [];
	private running?: Running;
	private transport?: Transport;
	private ready = false;
	private workerFailures: number[] = [];
	private backendFailures: number[] = [];
	private disposed = false;
	private timer?: ReturnType<typeof setTimeout>;
	private idleTimer?: ReturnType<typeof setTimeout>;
	private diskTimer?: ReturnType<typeof setTimeout>;

	constructor(
		private readonly factory: TransportFactory,
		private readonly callbacks: SchedulerCallbacks,
	) {}

	update(document: DocumentSnapshot): void {
		if (this.disposed) {
			return;
		}
		clearTimeout(this.idleTimer);
		this.documents.set(document.uri, document);
		this.editedDocuments.add(document.uri);
		this.invalidate();
		this.scheduleDocuments();
		this.pump();
	}

	// Membership can grow during analysis. Replay the job with newly discovered
	// open inputs before accepting its result, keeping the caller's cancellation token.
	discoveredImport(): void {
		if (this.running) {
			this.running.repeat = true;
		}
	}

	importChanged(): void {
		this.invalidate();
		this.scheduleDocuments();
		this.pump();
	}

	close(uri: string): void {
		this.documents.delete(uri);
		this.editedDocuments.delete(uri);
		this.invalidate();
		this.pending = this.pending.filter((job) => job.uri !== uri);
		this.scheduleDocuments();
		if (this.documents.size === 0) {
			this.idleTimer = setTimeout(() => {
				this.dispose();
				this.callbacks.idle();
			}, 60_000);
		}
		this.pump();
	}

	get settings() {
		return this.config;
	}

	configure(config: ProjectOptions): void {
		if (JSON.stringify(config) === JSON.stringify(this.config)) {
			return;
		}
		const backendChanged = compilerBackendSetting(config) !== compilerBackendSetting(this.config);
		this.config = config;
		this.invalidate();
		if (backendChanged) {
			this.stopTransport();
			this.workerFailures = [];
			this.backendFailures = [];
			this.forcedTypeScript6 = false;
		}
		this.pending = this.pending.filter((job) => job.operation !== 'diagnostics');
		if (!config.disable) {
			this.scheduleDocuments();
		}
		this.pump();
	}

	/** Disk changes are replayed after a failed Work item, alongside the latest Overlays. */
	changedFiles(changes: readonly FileEvent[]): void {
		if (this.disposed || changes.length === 0) {
			return;
		}
		this.fileChanges.push(...changes);
		this.invalidate();
		this.scheduleDocuments();
		this.pump();
	}

	request(
		operation: Exclude<Operation, 'diagnostics'>,
		uri: string,
		params: unknown,
	): { promise: Promise<unknown>; cancel: () => void } {
		const job: Job = {
			id: this.nextId++,
			operation,
			uri,
			params,
			priority: 0,
			due: Date.now(),
			queuedAt: Date.now(),
		};
		const promise = new Promise<unknown>((resolve, reject) => {
			job.resolve = resolve;
			job.reject = reject;
		});
		if (this.disposed || this.config.disable || !this.documents.has(uri)) {
			job.reject!(new AnalysisCancelled(-32801, 'Document is no longer available'));
		} else if (this.isPaused()) {
			job.reject!(
				new AnalysisCancelled(-32803, 'Lit analysis paused after repeated worker failures'),
			);
		} else {
			this.pending.push(job);
			if (this.running?.job.operation === 'diagnostics') {
				this.cancelRunning();
				this.enqueueDiagnostic(this.running.job.uri, this.running.job.priority, Date.now());
			}
			this.pump();
		}
		return {
			promise,
			cancel: () => {
				this.pending = this.pending.filter((item) => item !== job);
				if (this.running?.job === job) {
					this.cancelRunning();
				}
				job.reject!(new AnalysisCancelled(-32800, 'Request cancelled'));
				this.pump();
			},
		};
	}

	private invalidate(): void {
		this.revision++;
		this.cancelRunning();
		const error = new AnalysisCancelled(-32801, 'Project changed during analysis');
		this.running?.job.reject?.(error);
		for (const job of this.pending) {
			job.reject?.(error);
		}
		this.pending = this.pending.filter((job) => job.operation === 'diagnostics');
	}

	private cancelRunning(): void {
		if (this.running) {
			Atomics.store(this.running.cancellation, 0, 1);
		}
	}

	private scheduleDocuments(): void {
		if (this.config.disable) {
			return;
		}
		const now = Date.now();
		for (const uri of this.documents.keys()) {
			const edited = this.editedDocuments.has(uri);
			this.enqueueDiagnostic(uri, edited ? 1 : 2, now + (edited ? 150 : 500));
		}
	}

	private enqueueDiagnostic(uri: string, priority: number, due: number): void {
		if (!this.documents.has(uri) || this.config.disable) {
			return;
		}
		this.pending = this.pending.filter((job) => job.operation !== 'diagnostics' || job.uri !== uri);
		this.pending.push({
			id: this.nextId++,
			operation: 'diagnostics',
			uri,
			params: { uri },
			priority,
			due,
			queuedAt: Date.now(),
		});
	}

	private startTransport(): void {
		const generation = ++this.transportGeneration;
		// A synchronous startup callback must only act on the returned transport.
		const deliver = (action: () => void) => {
			if (generation !== this.transportGeneration) {
				return;
			}
			if (this.transport) {
				action();
			} else {
				queueMicrotask(() => deliver(action));
			}
		};
		try {
			this.transport = this.factory(
				(event) => deliver(() => this.receive(event)),
				(error) => deliver(() => this.fail(error)),
				this.forcedTypeScript6 ? 'typescript6' : compilerBackendSetting(this.config),
			);
		} catch (error) {
			this.fail(asError(error));
		}
	}

	// One job at a time. Even cancelled jobs apply their overlays before running
	// analysis. A failed transport always restarts with a full replacement.
	private documentBatch() {
		const current = [...this.documents.values(), ...(this.callbacks.imports?.() ?? [])];
		const previous = this.sent;
		this.sent = current;
		const incremental =
			current.length === previous.length &&
			current.every(
				(doc, i) => doc.uri === previous[i].uri && doc.inputUri === previous[i].inputUri,
			);
		const documents = incremental
			? current.filter((doc, i) => {
					const old = previous[i];
					return (
						doc.version !== old.version ||
						doc.languageId !== old.languageId ||
						doc.text !== old.text
					);
				})
			: current;
		return { documents, incremental };
	}

	private pump(): void {
		clearTimeout(this.timer);
		if (this.disposed || this.running || this.pending.length === 0) {
			return;
		}
		if (!this.transport) {
			if (this.isPaused()) {
				return;
			}
			this.startTransport();
			return;
		}
		if (!this.ready) {
			return;
		}
		const now = Date.now();
		const eligible = this.pending
			.filter((job) => job.due <= now)
			.sort((a, b) => a.priority - b.priority || a.id - b.id);
		const job = eligible[0];
		if (!job) {
			this.timer = setTimeout(
				() => this.pump(),
				Math.max(0, Math.min(...this.pending.map((item) => item.due)) - now),
			);
			return;
		}
		this.pending = this.pending.filter((item) => item !== job);
		const cancellation = new Int32Array(new SharedArrayBuffer(4));
		const fileChanges = this.fileChanges;
		this.fileChanges = [];
		this.running = {
			job,
			revision: this.revision,
			cancellation,
			version: this.documents.get(job.uri)?.version,
			fileChanges,
		};
		if (
			(this.config.logging && this.config.logging !== 'off') ||
			process.env.LITLUPE_PERFORMANCE === '1'
		) {
			this.callbacks.log(
				'Lit queue ' + JSON.stringify({ operation: job.operation, delay: now - job.queuedAt }),
			);
		}
		try {
			this.transport.post({
				id: job.id,
				revision: this.revision,
				operation: job.operation,
				params: job.params,
				...this.documentBatch(),
				config: this.config,
				fileChanges,
				cancellation: cancellation.buffer as SharedArrayBuffer,
			});
		} catch (error) {
			this.fail(asError(error));
		}
	}

	private receive(event: WorkerEvent): void {
		if (this.disposed) {
			return;
		}
		if (event.type === 'fallback') {
			this.forcedTypeScript6 = true;
			this.notifyFallback(event.reason);
			return;
		}
		if (event.type === 'backendFailure') {
			this.fail(new CompilerBackendFailure(event.reason));
			return;
		}
		if (event.type === 'ready') {
			this.ready = true;
			this.pump();
			return;
		}
		if (event.type === 'log') {
			this.callbacks.log(event.message);
			return;
		}
		if (event.type === 'inputs') {
			return;
		}
		if (event.type === 'changed') {
			if (this.diskTimer == null) {
				this.invalidate();
				this.diskTimer = setTimeout(() => {
					this.diskTimer = undefined;
					this.scheduleDocuments();
					this.pump();
				}, 50);
			}
			return;
		}
		const running = this.running;
		if (!running || running.job.id !== event.id) {
			return;
		}
		const document = this.documents.get(running.job.uri);
		const stale = event.cancelled || this.isStale(running, event.revision);
		if (!stale && event.error) {
			this.fail(new Error(event.error.replace(/^(?:Error:\s*)+/, '')));
			return;
		}
		this.running = undefined;
		if (stale) {
			running.job.reject?.(new AnalysisCancelled(-32801, 'Analysis superseded'));
		} else if (running.repeat) {
			this.pending.unshift(running.job);
		} else if (running.job.operation === 'diagnostics') {
			if (document) {
				this.editedDocuments.delete(document.uri);
				this.callbacks.diagnostics(document, event.result);
			}
		} else {
			running.job.resolve?.(event.result);
		}
		this.pump();
	}

	private isStale(running: Running, revision = running.revision): boolean {
		return (
			Atomics.load(running.cancellation, 0) !== 0 ||
			revision !== this.revision ||
			this.documents.get(running.job.uri)?.version !== running.version
		);
	}

	private fail(error: Error): void {
		if (this.disposed) {
			return;
		}
		const automatic =
			!this.forcedTypeScript6 && compilerBackendSetting(this.config) === 'automatic';
		const recoverable = error instanceof CompilerBackendFailure && automatic;
		const running = this.running;
		const starting = !this.ready;
		const retryRunning =
			running != null && running.job.operation !== 'diagnostics' && !this.isStale(running);
		if (!recoverable) {
			running?.job.reject?.(error);
		}
		this.stopTransport();
		if (recoverable) {
			// The replacement backend (a restarted TypeScript 7.1 process, then TypeScript 6) answers these instead.
			if (retryRunning) {
				this.pending.unshift(running.job);
			}
		}
		this.callbacks.error(error);
		const now = Date.now();
		if (recoverable) {
			// Compiler process recovery has its own budget; neither kind of failure consumes the other.
			this.backendFailures = pruneFailures(this.backendFailures, BACKEND_FAILURE_WINDOW_MS, now);
			this.backendFailures.push(now);
			if (this.backendFailures.length > 1) {
				this.forcedTypeScript6 = true;
				this.workerFailures = [];
				this.notifyFallback(
					`TypeScript 7.1 crashed again after its automatic restart: ${error.message}`,
				);
			}
		} else {
			this.workerFailures.push(now);
		}
		const paused = this.isPaused(now);
		// Requests that never left the queue can survive a startup retry.
		if (paused || (!recoverable && !starting)) {
			for (const job of this.pending) {
				job.reject?.(error);
			}
			this.pending = [];
		}
		if (!paused) {
			this.scheduleDocuments();
			this.pump();
		} else {
			this.callbacks.paused?.(
				`Lit analysis paused after repeated worker failures: ${error.message}`,
			);
		}
	}

	private isPaused(now = Date.now()): boolean {
		this.workerFailures = pruneFailures(this.workerFailures, WORKER_FAILURE_WINDOW_MS, now);
		return this.workerFailures.length > 1;
	}

	private notifyFallback(reason: string): void {
		if (this.fallbackNotified) {
			return;
		}
		this.fallbackNotified = true;
		reason = fallbackReason(reason);
		this.callbacks.log(reason);
		this.callbacks.fallback?.(reason);
	}

	private stopTransport(): void {
		this.cancelRunning();
		if (this.running) {
			this.fileChanges.unshift(...this.running.fileChanges);
		}
		this.running = undefined;
		clearTimeout(this.timer);
		this.transportGeneration++;
		this.sent = [];
		this.ready = false;
		if (this.transport) {
			const transport = this.transport;
			this.transport = undefined;
			const closing = disposeTransport(transport)
				.catch((error) => this.callbacks.error(asError(error)))
				.finally(() => {
					this.disposals.delete(closing);
				});
			this.disposals.add(closing);
		}
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		clearTimeout(this.timer);
		clearTimeout(this.idleTimer);
		clearTimeout(this.diskTimer);
		const error = new AnalysisCancelled(-32800, 'Server shut down');
		this.running?.job.reject?.(error);
		for (const job of this.pending) {
			job.reject?.(error);
		}
		this.pending = [];
		this.stopTransport();
		await Promise.all(this.disposals);
	}
}

function pruneFailures(timestamps: readonly number[], windowMs: number, now: number): number[] {
	const cutoff = now - windowMs;
	return timestamps.filter((timestamp) => timestamp > cutoff);
}

async function disposeTransport(transport: Transport): Promise<void> {
	await transport.dispose();
}

function asError(error: unknown): Error {
	return error instanceof Error ? error : new Error(String(error));
}
