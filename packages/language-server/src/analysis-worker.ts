import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { parentPort, workerData } from 'node:worker_threads';
import ts from 'typescript';

import type { CompilerBackendSetting } from './compiler-backend.js';
import type { Work, WorkerEvent } from './worker-protocol.js';

import { AnalysisEngine } from './analysis-engine.js';
import { CompilerBackendFailure } from './compiler-backend.js';
import { fileIdentity } from './project-config.js';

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
const { configFile, compilerBackend } = workerData as {
	configFile: string;
	compilerBackend: CompilerBackendSetting;
};
const engine = new AnalysisEngine(
	configFile,
	(configChanged) => send({ type: 'changed', configChanged }),
	compilerBackend,
	(reason) => send({ type: 'fallback', reason }),
	// Reported as soon as the process exits, even between Work items, so the Project restarts it before the next one.
	(reason) => send({ type: 'backendFailure', reason }),
);
let previous: readonly string[] = [];

function publishInputs() {
	const files = engine.inputs;
	if (previous === files) {
		return;
	}
	const changed = previous.length !== files.length || previous.some((file, i) => file !== files[i]);
	previous = files;
	if (changed) {
		send({
			type: 'inputs',
			files: new Map(files.map((file) => [fileIdentity(file), file])),
			watch: engine.backendKind === 'typescript71',
		});
	}
}

publishInputs();
port.on('close', () => engine.dispose());
port.on('message', (work: Work | { type: 'dispose' }) => {
	if ('type' in work) {
		engine.dispose();
		port.close();
		return;
	}
	const flag = new Int32Array(work.cancellation);
	const cancelled = () => Atomics.load(flag, 0) !== 0;
	try {
		const result = engine.run(
			work.operation,
			work.params,
			work.documents,
			work.config,
			cancelled,
			work.fileChanges,
		);
		publishInputs();
		send({ type: 'result', id: work.id, revision: work.revision, result, cancelled: cancelled() });
	} catch (error) {
		if (error instanceof CompilerBackendFailure) {
			send({ type: 'backendFailure', reason: error.message });
			return;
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
	}
});
send({ type: 'ready', backend: engine.backendKind });
