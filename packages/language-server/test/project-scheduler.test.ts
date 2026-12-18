import type { TestContext } from 'vitest';

import assert from 'node:assert/strict';
import { test, vi } from 'vitest';

import type { CompilerBackendSetting } from '../lib/compiler-backend.js';
import type { Work, WorkerEvent, DocumentSnapshot } from '../lib/worker-protocol.js';

import { CompilerBackendFailure } from '../lib/compiler-backend.js';
import {
	ProjectScheduler,
	AnalysisCancelled,
	type Transport,
	type TransportFactory,
} from '../lib/project-scheduler.js';

const document = (uri = 'file:///app.ts', version = 1): DocumentSnapshot => ({
	uri,
	version,
	languageId: 'typescript',
	text: `version ${version}`,
});

function fixture(
	t: TestContext,
	imports?: () => DocumentSnapshot[],
	startup?: (attempt: number, transport: Transport, ...args: Parameters<TransportFactory>) => void,
) {
	vi.useFakeTimers();
	t.onTestFinished(() => {
		vi.useRealTimers();
	});
	const workers: Array<{
		receive: (event: WorkerEvent) => void;
		fail: (error: Error) => void;
		jobs: Work[];
		disposed: boolean;
		backend: CompilerBackendSetting;
	}> = [];
	const publications: Array<{ document: DocumentSnapshot; result: unknown }> = [];
	const errors: Error[] = [];
	const fallbacks: string[] = [];
	const pauses: string[] = [];
	let idle = false;
	const scheduler = new ProjectScheduler(
		(receive, fail, backend) => {
			const worker = { receive, fail, jobs: [] as Work[], disposed: false, backend };
			workers.push(worker);
			const transport: Transport = {
				post: (work) => worker.jobs.push(work),
				dispose: () => {
					worker.disposed = true;
				},
			};
			startup?.(workers.length, transport, receive, fail, backend);
			return transport;
		},
		{
			imports,
			diagnostics: (doc, result) => publications.push({ document: doc, result }),
			log: () => {},
			error: (error) => errors.push(error),
			fallback: (reason) => fallbacks.push(reason),
			paused: (reason) => pauses.push(reason),
			idle: () => {
				idle = true;
			},
		},
	);
	t.onTestFinished(() => scheduler.dispose());
	const finish = (work: Work, result: unknown = [], cancelled = false) =>
		workers
			.at(-1)!
			.receive({ type: 'result', id: work.id, revision: work.revision, result, cancelled });
	return {
		scheduler,
		workers,
		publications,
		errors,
		fallbacks,
		pauses,
		finish,
		idle: () => idle,
		tick: (ms: number) => vi.advanceTimersByTime(ms),
		ready: () => workers.at(-1)!.receive({ type: 'ready' }),
	};
}

test('rapid edits coalesce, retain all latest overlays and publish only the latest version', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	for (let version = 2; version <= 10; version++) {
		f.tick(20);
		f.scheduler.update(document(undefined, version));
	}
	f.tick(149);
	assert.equal(f.workers[0].jobs.length, 0);
	f.tick(1);
	const job = f.workers[0].jobs[0];
	assert.equal(job.documents[0].version, 10);
	f.scheduler.update(document(undefined, 11));
	assert.equal(Atomics.load(new Int32Array(job.cancellation), 0), 1);
	f.finish(job, ['stale']);
	assert.equal(f.publications.length, 0);
	f.tick(150);
	const next = f.workers[0].jobs[1];
	f.finish(next, ['fresh']);
	assert.equal(f.publications[0].document.version, 11);
});

test('automatic restarts TypeScript 7.1 once, then falls back to TypeScript 6 with one notification', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.tick(150);
	const changed = [{ uri: 'file:///peer.ts', type: 1 as const }];
	f.scheduler.changedFiles(changed);
	f.finish(f.workers[0].jobs[0]);
	f.tick(150);
	assert.deepEqual(f.workers[0].jobs.at(-1)!.fileChanges, changed);
	f.workers[0].receive({ type: 'backendFailure', reason: 'compiler pipe closed' });
	assert.equal(f.workers[1].backend, 'automatic');
	f.ready();
	f.tick(150);
	assert.deepEqual(f.workers[1].jobs[0].fileChanges, changed);
	f.workers[1].receive({ type: 'backendFailure', reason: 'compiler pipe closed again' });
	assert.equal(f.workers[2].backend, 'typescript6');
	assert.equal(f.fallbacks.length, 1);
	assert.match(f.fallbacks[0], /crashed again.*compiler pipe closed again/);
	f.ready();
	f.tick(150);
	f.finish(f.workers[2].jobs[0], ['fallback result']);
	assert.equal(f.publications.length, 1);
	// A late event from the disposed generation cannot produce a second notification.
	f.workers[0].receive({ type: 'fallback', reason: 'late event' });
	f.workers[2].receive({ type: 'fallback', reason: 'duplicate' });
	assert.equal(f.fallbacks.length, 1);
});

for (const reason of [
	'TypeScript 7.1 failed to start: spawn tsc EACCES',
	"TypeScript 7.1 rejected the Project config: Option 'baseUrl' was removed.",
]) {
	test(`worker fallback is reported once and survives a worker restart: ${reason}`, (t) => {
		const f = fixture(t);
		f.scheduler.update(document());
		f.workers[0].receive({ type: 'fallback', reason });
		f.workers[0].receive({ type: 'fallback', reason });
		f.ready();
		f.workers[0].fail(new Error('worker failed after fallback'));
		assert.equal(f.workers[1].backend, 'typescript6');
		f.workers[1].receive({ type: 'fallback', reason });
		assert.deepEqual(f.fallbacks, [reason.endsWith('.') ? reason : reason + '.']);
	});
}

test('changing Compiler backend recreates the Project worker with current Overlays', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.tick(150);
	const old = f.workers[0].jobs[0];
	f.scheduler.configure({ compilerBackend: 'typescript6' });
	assert.equal(f.workers[0].disposed, true);
	assert.equal(Atomics.load(new Int32Array(old.cancellation), 0), 1);
	assert.equal(f.workers[1].backend, 'typescript6');
	f.workers[0].receive({
		type: 'result',
		id: old.id,
		revision: old.revision,
		result: ['stale'],
		cancelled: false,
	});
	f.ready();
	f.tick(150);
	assert.deepEqual(f.workers[1].jobs[0].documents, [document()]);
	f.finish(f.workers[1].jobs[0]);
	f.scheduler.configure({ compilerBackend: 'automatic' });
	assert.equal(f.workers[2].backend, 'automatic');
});

test('interactive requests preempt diagnostics and background peers remain deferred', async (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.tick(150);
	f.finish(f.workers[0].jobs.at(-1)!);
	f.scheduler.update(document('file:///peer.ts'));
	f.tick(150);
	f.finish(f.workers[0].jobs.at(-1)!);
	f.tick(350);
	f.finish(f.workers[0].jobs.at(-1)!);
	const baseline = f.workers[0].jobs.length;
	f.scheduler.update(document(undefined, 2));
	f.tick(150);
	const diagnostic = f.workers[0].jobs.at(-1)!;
	const task = f.scheduler.request('hover', 'file:///app.ts', {});
	assert.equal(Atomics.load(new Int32Array(diagnostic.cancellation), 0), 1);
	f.finish(diagnostic, [], true);
	const request = f.workers[0].jobs.at(-1)!;
	assert.equal(request.operation, 'hover');
	f.finish(request, { contents: 'hover' });
	assert.deepEqual(await task.promise, { contents: 'hover' });
	const resumed = f.workers[0].jobs.at(-1)!;
	assert.equal(resumed.operation, 'diagnostics');
	f.finish(resumed);
	f.tick(349);
	assert.equal(f.workers[0].jobs.length, baseline + 3);
	f.tick(1);
	assert.equal(f.workers[0].jobs.length, baseline + 4);
});

test('edits in two documents both stay ahead of background refresh', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.scheduler.update(document('file:///peer.ts'));
	f.ready();
	f.tick(150);
	const first = f.workers[0].jobs[0];
	f.finish(first);
	assert.equal(f.workers[0].jobs.length, 2);
	assert.notDeepEqual(first.params, f.workers[0].jobs[1].params);
});

test('client cancellation, configuration and close/reopen reject stale request and diagnostic results', async (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	const cancelled = f.scheduler.request('completion', document().uri, {});
	const cancellation = assert.rejects(
		cancelled.promise,
		(error) => error instanceof AnalysisCancelled && error.code === -32800,
	);
	cancelled.cancel();
	await cancellation;
	f.finish(f.workers[0].jobs[0], {}, true);
	const pending = f.scheduler.request('rename', document().uri, {});
	const stale = assert.rejects(
		pending.promise,
		(error) => error instanceof AnalysisCancelled && error.code === -32801,
	);
	f.scheduler.configure({ strict: true });
	await stale;
	f.finish(f.workers[0].jobs[1], {});
	f.tick(500);
	const old = f.workers[0].jobs[2];
	f.scheduler.close(document().uri);
	f.scheduler.update(document());
	f.finish(old, ['old lifecycle']);
	assert.equal(f.publications.length, 0);
	f.tick(150);
	f.finish(f.workers[0].jobs[3], ['new lifecycle']);
	assert.equal(f.publications.length, 1);
});

test('disk changes invalidate results and conservatively refresh open peers', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.tick(150);
	const old = f.workers[0].jobs[0];
	f.workers[0].receive({ type: 'changed' });
	f.tick(50);
	f.finish(old, ['stale']);
	assert.equal(f.publications.length, 0);
	f.tick(500);
	const next = f.workers[0].jobs[1];
	assert.ok(next.revision > old.revision);
	f.finish(next);
	assert.equal(f.publications.length, 1);
});

test('one worker recovery replays current buffers, a second failure does not loop', async (t) => {
	const f = fixture(t);
	f.scheduler.configure({ compilerBackend: 'typescript6' });
	f.scheduler.update(document());
	f.ready();
	const task = f.scheduler.request('hover', document().uri, {});
	const rejected = assert.rejects(task.promise, /crashed/);
	f.workers[0].fail(new Error('crashed'));
	await rejected;
	assert.equal(f.workers[0].disposed, true);
	assert.equal(f.workers.length, 2);
	f.ready();
	f.tick(500);
	assert.equal(f.workers[1].jobs[0].documents[0].text, document().text);
	f.workers[1].fail(new Error('crashed again'));
	f.scheduler.update(document(undefined, 2));
	assert.equal(f.workers.length, 2);
	assert.equal(f.errors.length, 2);
});

test('disabled analysis does not clear existing publications and idle sessions terminate', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.tick(150);
	f.finish(f.workers[0].jobs[0], ['warning']);
	f.scheduler.configure({ disable: true });
	f.tick(1000);
	assert.equal(f.publications.length, 1);
	assert.equal(f.workers[0].jobs.length, 1);
	f.scheduler.close(document().uri);
	f.tick(59_999);
	assert.equal(f.idle(), false);
	f.tick(1);
	assert.equal(f.idle(), true);
	assert.equal(f.workers[0].disposed, true);
});

for (const backend of ['automatic', 'typescript6'] as const) {
	test(`analyzer exceptions on ${backend} restart once without attributing them to TypeScript 7.1`, (t) => {
		const f = fixture(t);
		f.scheduler.configure({ compilerBackend: backend });
		f.scheduler.update(document());
		for (let attempt = 0; attempt < 2; attempt++) {
			f.ready();
			f.tick(500);
			const work = f.workers[attempt].jobs[0];
			f.workers[attempt].receive({
				type: 'result',
				id: work.id,
				revision: work.revision,
				result: null,
				cancelled: false,
				error: 'analyzer exception',
			});
		}
		assert.equal(f.workers.length, 2);
		assert.equal(f.errors.length, 2);
		assert.deepEqual(f.fallbacks, []);
	});
}

test('two ordinary worker failures in Automatic do not force a compiler fallback', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.workers[0].fail(new Error('analyzer worker exception'));
	f.workers[1].fail(new Error('another analyzer worker exception'));
	assert.equal(f.workers.length, 2);
	assert.equal(f.errors.length, 2);
	assert.deepEqual(f.fallbacks, []);
});

test('a worker failure does not consume the TypeScript 7.1 process restart', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.workers[0].fail(new Error('unrelated worker failure'));
	f.workers[1].receive({ type: 'backendFailure', reason: 'compiler process exited' });
	assert.equal(f.workers[2].backend, 'automatic');
	assert.deepEqual(f.fallbacks, []);
	f.workers[2].receive({ type: 'backendFailure', reason: 'compiler process exited again' });
	assert.equal(f.workers[3].backend, 'typescript6');
	assert.equal(f.fallbacks.length, 1);
});

test('a compiler process restart does not reset the ordinary worker failure budget', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.workers[0].fail(new Error('first analyzer exception'));
	f.workers[1].receive({ type: 'backendFailure', reason: 'compiler process exited' });
	f.workers[2].fail(new Error('second analyzer exception'));
	assert.equal(f.workers.length, 3);
	assert.equal(f.errors.length, 3);
	assert.deepEqual(f.fallbacks, []);
});

test('requests in flight when TypeScript 7.1 fails are answered by the restarted backend, then TypeScript 6', async (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	for (const backend of ['automatic', 'typescript6'] as const) {
		const hover = f.scheduler.request('hover', 'file:///app.ts', {});
		const definition = f.scheduler.request('definition', 'file:///app.ts', {});
		const crashed = f.workers.at(-1)!;
		assert.equal(crashed.jobs.at(-1)!.operation, 'hover');
		crashed.receive({
			type: 'backendFailure',
			reason: 'TypeScript 7.1 process exited (signal SIGKILL)',
		});
		const next = f.workers.at(-1)!;
		assert.notEqual(next, crashed);
		assert.equal(next.backend, backend);
		f.ready();
		f.finish(next.jobs[0], 'hover result');
		f.finish(next.jobs[1], 'definition result');
		assert.deepEqual(
			next.jobs.map((job) => job.operation),
			['hover', 'definition'],
		);
		assert.equal(await hover.promise, 'hover result');
		assert.equal(await definition.promise, 'definition result');
	}
	assert.equal(f.fallbacks.length, 1);
	assert.match(f.fallbacks[0], /crashed again.*exited/);
});

test('cancelled or superseded requests in flight are not re-queued when TypeScript 7.1 fails', async (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	const cancelled = f.scheduler.request('hover', 'file:///app.ts', {});
	const cancelledRejection = assert.rejects(
		cancelled.promise,
		(error) => error instanceof AnalysisCancelled && error.code === -32800,
	);
	cancelled.cancel();
	await cancelledRejection;
	f.workers[0].receive({
		type: 'backendFailure',
		reason: 'TypeScript 7.1 process exited (signal SIGKILL)',
	});
	f.ready();
	assert.deepEqual(f.workers[1].jobs, []);

	const superseded = f.scheduler.request('definition', 'file:///app.ts', {});
	const supersededRejection = assert.rejects(
		superseded.promise,
		(error) => error instanceof AnalysisCancelled && error.code === -32801,
	);
	f.scheduler.update(document('file:///app.ts', 2));
	await supersededRejection;
	f.workers[1].receive({
		type: 'backendFailure',
		reason: 'TypeScript 7.1 process exited (signal SIGKILL)',
	});
	f.ready();
	assert.deepEqual(
		f.workers[2].jobs.filter((job) => job.operation !== 'diagnostics'),
		[],
	);
});

test('ordinary worker failure budget resets after the sliding window and surfaces pause', async (t) => {
	const f = fixture(t);
	f.scheduler.configure({ compilerBackend: 'typescript6' });
	f.scheduler.update(document());
	f.ready();
	f.workers[0].fail(new Error('first crash'));
	assert.equal(f.workers.length, 2);
	assert.deepEqual(f.pauses, []);
	f.ready();
	f.workers[1].fail(new Error('second crash'));
	assert.equal(f.workers.length, 2);
	assert.equal(f.pauses.length, 1);
	assert.match(f.pauses[0], /paused.*second crash/i);
	const pausedRequest = f.scheduler.request('hover', 'file:///app.ts', {});
	await assert.rejects(
		pausedRequest.promise,
		(error) =>
			error instanceof AnalysisCancelled && error.code === -32803 && /paused/i.test(error.message),
	);
	// Once the failure window expires, the scheduler recovers automatically on new work.
	f.tick(120_001);
	f.scheduler.update(document('file:///app.ts', 2));
	assert.equal(f.workers.length, 3);
	f.ready();
	f.tick(150);
	f.finish(f.workers[2].jobs[0], ['recovered']);
	assert.equal(f.publications.length, 1);
	// Two unrelated failures spaced beyond the window never pause the project.
	f.workers[2].fail(new Error('isolated crash 1'));
	assert.equal(f.workers.length, 4);
	f.tick(120_001);
	f.ready();
	f.workers[3].fail(new Error('isolated crash 2'));
	assert.equal(f.workers.length, 5);
	assert.equal(f.pauses.length, 1);
});

test('TypeScript 7.1 crash budget resets after the sliding window', (t) => {
	const f = fixture(t);
	f.scheduler.update(document());
	f.ready();
	f.workers[0].receive({ type: 'backendFailure', reason: 'first 7.1 exit' });
	assert.equal(f.workers[1].backend, 'automatic');
	assert.deepEqual(f.fallbacks, []);
	// An unrelated crash after the 5-minute window restarts 7.1 instead of pinning TS 6.
	f.tick(300_001);
	f.ready();
	f.workers[1].receive({ type: 'backendFailure', reason: 'later 7.1 exit' });
	assert.equal(f.workers[2].backend, 'automatic');
	assert.deepEqual(f.fallbacks, []);
	// A second crash inside the window falls back to TS 6.
	f.ready();
	f.workers[2].receive({ type: 'backendFailure', reason: 'repeat 7.1 exit' });
	assert.equal(f.workers[3].backend, 'typescript6');
	assert.equal(f.fallbacks.length, 1);
	// Switching backend back to automatic gives TypeScript 7.1 a fresh crash budget without duplicating the notice.
	f.scheduler.configure({ compilerBackend: 'typescript6' });
	f.scheduler.configure({ compilerBackend: 'automatic' });
	assert.equal(f.workers.at(-1)!.backend, 'automatic');
	f.workers.at(-1)!.receive({ type: 'backendFailure', reason: 'new crash 1' });
	assert.equal(f.workers.at(-1)!.backend, 'automatic');
	f.workers.at(-1)!.receive({ type: 'backendFailure', reason: 'new crash 2' });
	assert.equal(f.workers.at(-1)!.backend, 'typescript6');
	assert.equal(f.fallbacks.length, 1);
});

test('new imported buffers replay the current request without becoming diagnostic owners', async (t) => {
	let imports: DocumentSnapshot[] = [];
	const f = fixture(t, () => imports);
	const doc = document();
	const widget = document('file:///nested/widget.ts', 8);
	f.scheduler.update(doc);
	f.ready();
	const request = f.scheduler.request('definition', doc.uri, {});
	const jobs = f.workers[0].jobs;
	imports = [widget];
	f.scheduler.discoveredImport();
	f.finish(jobs[0], 'disk');
	assert.deepEqual(jobs[1].documents, [doc, widget]);
	f.finish(jobs[1], 'unsaved');
	assert.equal(await request.promise, 'unsaved');
	f.tick(500);
	imports = [document(widget.uri, 9)];
	f.scheduler.importChanged();
	f.finish(jobs[2], 'stale');
	assert.equal(f.publications.length, 0);
	f.tick(500);
	f.finish(jobs[3], 'current');
	assert.deepEqual(f.publications, [{ document: doc, result: 'current' }]);
	f.workers[0].receive({ type: 'backendFailure', reason: 'failed' });
	f.ready();
	f.tick(500);
	assert.deepEqual(f.workers[1].jobs[0].documents, [doc, ...imports]);
	f.workers[1].receive({ type: 'backendFailure', reason: 'failed again' });
	f.ready();
	f.tick(500);
	assert.deepEqual(f.workers[2].jobs[0].documents, [doc, ...imports]);
	f.finish(f.workers[2].jobs[0]);
	f.tick(1000);
	assert.equal(f.workers[2].jobs.length, 1);
});

test('startup retries a throwing factory without waiting for another request', async (t) => {
	const f = fixture(t, undefined, (attempt) => {
		if (attempt === 1) {
			throw new Error('could not start worker');
		}
	});
	f.scheduler.update(document());
	assert.equal(f.workers.length, 2);
	const task = f.scheduler.request('hover', document().uri, {});
	f.workers[0].fail(new Error('late failure'));
	f.ready();
	const work = f.workers[1].jobs[0];
	assert.deepEqual(work.documents, [document()]);
	f.finish(work, 'hover');
	assert.equal(await task.promise, 'hover');
	assert.equal(f.errors.length, 1);
});

test('startup settles queued work when the replacement factory throws and resumes after the pause', async (t) => {
	const f = fixture(t, undefined, (attempt) => {
		if (attempt === 2) {
			throw new Error('factory unavailable');
		}
	});
	f.scheduler.update(document());
	const requests = ['hover', 'definition'] as const;
	const rejected = requests.map((op) =>
		assert.rejects(f.scheduler.request(op, document().uri, {}).promise, /factory unavailable/),
	);
	f.workers[0].fail(new Error('startup failed'));
	await Promise.all(rejected);
	assert.equal(f.pauses.length, 1);
	assert.equal(f.workers.length, 2);
	assert.deepEqual(f.fallbacks, []);
	assert.equal(vi.getTimerCount(), 0);
	await assert.rejects(f.scheduler.request('hover', document().uri, {}).promise, /paused/);
	f.tick(120001);
	f.scheduler.update(document(undefined, 2));
	f.ready();
	f.tick(150);
	assert.deepEqual(f.workers[2].jobs[0].documents, [document(undefined, 2)]);
});

test('startup callbacks before factory return honor cancellation, stale events and shutdown', async (t) => {
	const f = fixture(t, undefined, (attempt, _transport, _receive, fail) => {
		if (attempt === 1) {
			fail(new Error('startup failed'));
		}
	});
	f.scheduler.update(document());
	await Promise.resolve();
	assert.equal(f.workers.length, 2);
	assert.ok(f.workers[0].disposed);
	const cancel = f.scheduler.request('hover', document().uri, {});
	cancel.cancel();
	await assert.rejects(cancel.promise, /cancelled/);
	const task = f.scheduler.request('definition', document().uri, {});
	f.workers[0].receive({ type: 'ready' });
	assert.deepEqual(f.workers[1].jobs, []);
	await f.scheduler.dispose();
	await assert.rejects(task.promise, /shut down/);
	f.ready();
	assert.ok(f.workers[1].disposed);
	assert.equal(vi.getTimerCount(), 0);
});

test('startup distinguishes synchronous backend failures from a persistent worker creation failure', async (t) => {
	const f = fixture(t, undefined, (_attempt, _transport, _receive, _fail, backend) => {
		if (backend === 'automatic') {
			throw new CompilerBackendFailure('compiler failed');
		}
		throw new Error('worker creation failed');
	});
	f.scheduler.update(document());
	assert.deepEqual(
		f.workers.map((w) => w.backend),
		['automatic', 'automatic', 'typescript6', 'typescript6'],
	);
	assert.equal(f.fallbacks.length, 1);
	assert.equal(f.pauses.length, 1);
	await assert.rejects(f.scheduler.request('rename', document().uri, {}).promise, /paused/);
	f.tick(300000);
	assert.equal(f.workers.length, 4);
	assert.equal(vi.getTimerCount(), 0);
});

test('startup handles a synchronous post failure and replays disk changes', async (t) => {
	const f = fixture(t, undefined, (attempt, transport) => {
		if (attempt === 1) {
			transport.post = () => {
				throw new Error('post failed');
			};
		}
	});
	f.scheduler.update(document());
	const changes = [{ uri: 'file:///widget.ts', type: 2 as const }];
	f.scheduler.changedFiles(changes);
	const task = f.scheduler.request('hover', document().uri, {});
	f.ready();
	await assert.rejects(task.promise, /post failed/);
	assert.ok(f.workers[0].disposed);
	f.ready();
	f.tick(150);
	assert.deepEqual(f.workers[1].jobs[0].fileChanges, changes);
});

test('startup retries only live queued requests when the replacement is immediately ready', async (t) => {
	const f = fixture(t, undefined, (attempt, transport, receive) => {
		if (attempt === 1) {
			transport.dispose = () => {
				throw new Error('dispose failed');
			};
		} else {
			receive({ type: 'ready' });
		}
	});
	f.scheduler.update(document());
	const cancelled = f.scheduler.request('hover', document().uri, {});
	const task = f.scheduler.request('definition', document().uri, {});
	const result = task.promise.catch((error: Error) => error);
	f.workers[0].fail(new Error('worker initialization failed'));
	cancelled.cancel();
	await assert.rejects(cancelled.promise, /cancelled/);
	const jobs = f.workers[1].jobs;
	assert.deepEqual(
		jobs.map((job) => job.operation),
		['definition'],
	);
	f.finish(jobs[0], 'definition');
	assert.equal(await result, 'definition');
	await f.scheduler.dispose();
	assert.deepEqual(
		f.errors.map((e) => e.message),
		['worker initialization failed', 'dispose failed'],
	);
	assert.equal(vi.getTimerCount(), 0);
});

test('diagnostic sweeps send each overlay once, then only changed text until membership changes', (t) => {
	const f = fixture(t);
	const docs = Array.from({ length: 50 }, (_, i) => ({
		...document('file:///peer-' + i + '.ts'),
		text: 'x'.repeat(20 * 1024),
	}));
	for (const doc of docs) {
		f.scheduler.update(doc);
	}
	f.ready();

	function sweep() {
		const jobs = f.workers.at(-1)!.jobs;
		const start = jobs.length;
		f.tick(500);
		for (let i = 0; i < docs.length; i++) {
			f.finish(jobs[start + i]);
		}
		const work = jobs.slice(start);
		assert.equal(work.length, docs.length);
		const sent = work.flatMap((job) => job.documents);
		assert.ok(sent.length <= docs.length);
		return sent;
	}

	assert.deepEqual(sweep(), docs);
	f.scheduler.changedFiles([{ uri: 'file:///disk.ts', type: 2 }]);
	assert.deepEqual(sweep(), []);
	for (const version of [2, 3, 4]) {
		docs[7] = document(docs[7].uri, version);
		f.scheduler.update(docs[7]);
	}
	assert.deepEqual(sweep(), [docs[7]]);
	f.scheduler.close(docs.pop()!.uri);
	assert.deepEqual(sweep(), docs);
	f.workers[0].fail(new Error('worker exited'));
	f.ready();
	assert.deepEqual(sweep(), docs);
});

test('same-version reopen with different text and preempted analysis synchronize once', async (t) => {
	const f = fixture(t);
	const doc = document();
	f.scheduler.update(doc);
	f.ready();
	f.tick(150);
	const jobs = f.workers[0].jobs;
	f.scheduler.close(doc.uri);
	const current = { ...doc, text: 'replacement' };
	f.scheduler.update(current);
	f.finish(jobs[0], [], true);
	f.tick(150);
	assert.deepEqual(jobs[1].documents, [current]);
	const task = f.scheduler.request('hover', doc.uri, {});
	f.finish(jobs[1], [], true);
	f.finish(jobs[2], 'current');
	assert.deepEqual(jobs[2].documents, []);
	assert.equal(await task.promise, 'current');
});
