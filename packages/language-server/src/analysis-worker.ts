import { PerfTracer } from '@litlupe/analyzer';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { parentPort, workerData } from 'node:worker_threads';
import ts from 'typescript';

import type { CompilerBackendSetting } from './compiler-backend.js';
import type { TraceControlConfig, Work, WorkerControl, WorkerEvent } from './worker-protocol.js';

import { AnalysisEngine } from './analysis-engine.js';
import { CompilerBackendFailure } from './compiler-backend.js';
import { fileIdentity, filePathFromUri } from './project-config.js';

if (parentPort == null) {
	throw new Error('Analysis worker requires a parent port');
}
const port = parentPort;
const send = (event: WorkerEvent) => port.postMessage(event);
const output = new Writable({
	write(chunk, _encoding, done) {
		send({ type: 'log', message: String(chunk).trimEnd() });
		done();
	},
});
globalThis.console = new Console({ stdout: output, stderr: output });
const { configFile, compilerBackend, trace } = workerData as {
	configFile: string;
	compilerBackend: CompilerBackendSetting;
	trace?: TraceControlConfig;
};

const tracer = new PerfTracer({
	dir: trace?.dir,
	rollingWindowMs: trace?.rollingWindowMs,
	rootDir: trace?.rootDir,
	hashPaths: trace?.hashPaths,
	observeRuntime: true,
});
tracer.metadata('thread_name', { name: `worker:${tracer.sanitizePath(configFile)}` });

let previous: readonly string[] | undefined;
let inputs = new Map<string, string[]>();

function invalidateInput(file: string) {
	// A symlink can change targets without changing the compiler's input list.
	if (!inputs.get(fileIdentity(file))?.includes(file) && previous?.includes(file)) {
		previous = undefined;
	}
}

function emitWorkerMeta(backend: 'typescript6' | 'typescript71', nativeChildPid?: number) {
	tracer.metadata('litlupe_meta', {
		configFile: tracer.sanitizePath(configFile),
		backend,
		nativeChildPid,
	});
}

const engine = new AnalysisEngine(
	configFile,
	(file) => {
		invalidateInput(file);
		send({ type: 'changed', file });
	},
	compilerBackend,
	(reason) => {
		emitWorkerMeta('typescript6');
		send({ type: 'fallback', reason });
	},
	// Reported as soon as the process exits, even between Work items, so the Project restarts it before the next one.
	(reason) => send({ type: 'backendFailure', reason }),
	tracer,
);

emitWorkerMeta(engine.backendKind, engine.childPid);

function publishInputs() {
	const files = engine.inputs;
	if (previous === files) {
		return;
	}
	const startUs = tracer.isActive ? tracer.nowUs() : undefined;
	const changed =
		previous?.length !== files.length || previous.some((file, i) => file !== files[i]);
	previous = files;
	if (changed) {
		inputs = Map.groupBy(files, fileIdentity);
		send({ type: 'inputs', files: inputs });
	}
	if (startUs != null) {
		tracer.complete('worker.publishInputs', 'worker', startUs, {
			inputCount: files.length,
			changed,
		});
	}
}

publishInputs();
port.on('close', () => {
	tracer.dispose();
	engine.dispose();
});

function handleControl(control: WorkerControl) {
	if (control.type === 'dispose') {
		tracer.dispose();
		engine.dispose();
		port.close();
		return;
	}
	let error: string | undefined;
	try {
		if (control.action === 'configure') {
			tracer.configure(control.config);
		} else {
			tracer.dumpRollingToDir(control.dir);
		}
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	}
	if (control.requestId != null) {
		send({ type: 'traceAck', requestId: control.requestId, error });
	}
}

function invalidateWorkChanges(work: Work) {
	for (const { uri } of work.fileChanges ?? []) {
		const file = filePathFromUri(uri);
		if (file) {
			invalidateInput(file);
		}
	}
}

function handleWorkFailure(
	work: Work,
	cancelled: () => boolean,
	error: unknown,
): 'cancelled' | 'error' {
	if (error instanceof CompilerBackendFailure) {
		send({ type: 'backendFailure', reason: error.message });
		return 'error';
	}
	const wasCancelled = cancelled() || error instanceof ts.OperationCanceledException;
	send({
		type: 'result',
		id: work.id,
		revision: work.revision,
		result: null,
		cancelled: wasCancelled,
		error: wasCancelled ? undefined : String(error instanceof Error ? error.stack : error),
	});
	return wasCancelled ? 'cancelled' : 'error';
}

function executeWork(work: Work) {
	const flag = new Int32Array(work.cancellation);
	const cancelled = () => Atomics.load(flag, 0) !== 0;
	const active = tracer.isActive;
	const startUs = active ? tracer.nowUs() : 0;
	if (active) {
		tracer.beginJobScope();
		tracer.flowEnd('job', 'flow', work.flowId ?? work.id, {
			jobId: work.id,
			operation: work.operation,
			revision: work.revision,
		});
	}
	let outcome: 'ok' | 'cancelled' | 'error' = 'ok';
	try {
		invalidateWorkChanges(work);
		const result = engine.run(
			work.operation,
			work.params,
			work.documents,
			work.config,
			cancelled,
			work.fileChanges,
			work.incremental,
		);
		publishInputs();
		const wasCancelled = cancelled();
		outcome = wasCancelled ? 'cancelled' : 'ok';
		send({ type: 'result', id: work.id, revision: work.revision, result, cancelled: wasCancelled });
	} catch (error) {
		outcome = handleWorkFailure(work, cancelled, error);
	} finally {
		if (active) {
			const { rules, compilerRpc } = tracer.endJobScope();
			tracer.complete('worker.job', 'worker', startUs, {
				jobId: work.id,
				operation: work.operation,
				revision: work.revision,
				backend: engine.backendKind,
				outcome,
				rules,
				compilerRpc,
			});
		}
	}
}

port.on('message', (work: Work | WorkerControl) => {
	if ('type' in work) {
		handleControl(work);
		return;
	}
	executeWork(work);
});
send({ type: 'ready', backend: engine.backendKind, nativeChildPid: engine.childPid });
