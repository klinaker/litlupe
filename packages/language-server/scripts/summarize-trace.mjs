#!/usr/bin/env node
import { mergeTraceShards } from '@litlupe/analyzer';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function percentile(sorted, p) {
	if (sorted.length === 0) {
		return 0;
	}
	const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
	return round(sorted[index]);
}

function stats(values) {
	if (values.length === 0) {
		return { count: 0, p50: 0, p95: 0, p99: 0, max: 0, total: 0 };
	}
	const sorted = [...values].sort((a, b) => a - b);
	let total = 0;
	for (const v of sorted) {
		total += v;
	}
	return {
		count: sorted.length,
		p50: percentile(sorted, 0.5),
		p95: percentile(sorted, 0.95),
		p99: percentile(sorted, 0.99),
		max: round(sorted.at(-1)),
		total: round(total),
	};
}

function round(n) {
	return Math.round(n * 100) / 100;
}

function pushMap(map, key, value) {
	const list = map.get(key) ?? [];
	list.push(value);
	map.set(key, list);
}

function addAgg(map, name, entry) {
	const existing = map.get(name);
	if (!existing) {
		map.set(name, { calls: entry.calls, totalMs: entry.totalMs, maxMs: entry.maxMs });
		return;
	}
	existing.calls += entry.calls;
	existing.totalMs += entry.totalMs;
	if (entry.maxMs > existing.maxMs) {
		existing.maxMs = entry.maxMs;
	}
}

function topAgg(map, limit = 10) {
	return [...map.entries()]
		.map(([name, s]) => ({
			name,
			calls: s.calls,
			totalMs: round(s.totalMs),
			maxMs: round(s.maxMs),
		}))
		.sort((a, b) => b.totalMs - a.totalMs)
		.slice(0, limit);
}

const PHASE_PREFIXES = [
	'sync.configUpdate',
	'sync.overlaySync',
	'sync.compiler.snapshotUpdate',
	'sync.invalidateFiles',
	'updateComponents.collectComponentChanges',
	'updateComponents.filesToRecheck',
	'updateComponents.findComponentsInFile',
	'updateComponents.refreshDeclarations',
	'updateComponents.analyzeSubclassExtensions',
	'updateDependencies',
	'documentStore.getDocumentAtPosition',
	'documentStore.getDocumentsInFile',
	'htmlService.',
	'cssService.',
	'worker.publishInputs',
];

function isTrackedPhase(name) {
	return PHASE_PREFIXES.some((prefix) =>
		prefix.endsWith('.') ? name.startsWith(prefix) : name === prefix,
	);
}

function loadTraceEvents(inputPath, outFile) {
	const resolved = path.resolve(inputPath);
	const stat = statSync(resolved);
	let traceFile = resolved;
	let mergeInfo = { shardCount: 1, malformedLines: 0 };
	if (stat.isDirectory()) {
		const merged = mergeTraceShards(resolved, outFile);
		traceFile = merged.outFile;
		mergeInfo = { shardCount: merged.shardCount, malformedLines: merged.malformedLines };
	}
	const parsed = JSON.parse(readFileSync(traceFile, 'utf8'));
	const traceEvents = Array.isArray(parsed) ? parsed : (parsed.traceEvents ?? []);
	return { traceFile, mergeInfo, traceEvents };
}

function computeTimeBounds(traceEvents) {
	let minTs = Number.POSITIVE_INFINITY;
	let maxTs = 0;
	for (const ev of traceEvents) {
		if (ev.ph === 'M' || typeof ev.ts !== 'number' || ev.ts <= 0) {
			continue;
		}
		if (ev.ts < minTs) {
			minTs = ev.ts;
		}
		const end = ev.ts + (typeof ev.dur === 'number' ? ev.dur : 0);
		if (end > maxTs) {
			maxTs = end;
		}
	}
	const baseTs = Number.isFinite(minTs) ? minTs : 0;
	return { baseTs, durationMs: baseTs > 0 ? round((maxTs - baseTs) / 1000) : 0 };
}

function createAccumulator() {
	return {
		workers: [],
		backends: new Set(),
		nativeChildPids: new Set(),
		byOperation: new Map(),
		byBackendOp: new Map(),
		cold: [],
		warm: [],
		seenColdWorker: new Set(),
		phaseTotals: new Map(),
		rules: new Map(),
		compilerRpc: new Map(),
		slowFiles: new Map(),
		cancelDrains: [],
		gcDurations: [],
		outliers: [],
		totalWorkerMs: 0,
		wastedWorkerMs: 0,
		cancelledJobs: 0,
		totalJobs: 0,
		peakHeapMb: 0,
		peakRssMb: 0,
	};
}

function recordMetaEvent(acc, ev) {
	if (ev.name !== 'litlupe_meta' || !ev.args) {
		return;
	}
	acc.workers.push({ tid: ev.tid, ...ev.args });
	if (ev.args.backend) {
		acc.backends.add(String(ev.args.backend));
	}
	if (typeof ev.args.nativeChildPid === 'number') {
		acc.nativeChildPids.add(ev.args.nativeChildPid);
	}
}

function recordCounterEvent(acc, ev) {
	if (ev.name !== 'process.memory' || !ev.args) {
		return;
	}
	if (typeof ev.args.heapUsedMb === 'number') {
		acc.peakHeapMb = Math.max(acc.peakHeapMb, ev.args.heapUsedMb);
	}
	if (typeof ev.args.rssMb === 'number') {
		acc.peakRssMb = Math.max(acc.peakRssMb, ev.args.rssMb);
	}
}

function mergeAggEntries(target, source) {
	if (!source) {
		return;
	}
	for (const [key, entry] of Object.entries(source)) {
		addAgg(target, key, entry);
	}
}

function recordColdOrWarm(acc, tid, backend, durMs) {
	const coldKey = `${tid}:${backend}`;
	if (acc.seenColdWorker.has(coldKey)) {
		acc.warm.push(durMs);
		return;
	}
	acc.seenColdWorker.add(coldKey);
	acc.cold.push(durMs);
}

function recordWorkerJob(acc, ev, durMs, offsetMs) {
	const args = ev.args ?? {};
	const op = String(args.operation ?? 'unknown');
	const backend = String(args.backend ?? 'unknown');
	const outcome = String(args.outcome ?? 'ok');
	acc.totalJobs++;
	acc.totalWorkerMs += durMs;
	acc.backends.add(backend);
	pushMap(acc.byOperation, op, durMs);
	pushMap(acc.byBackendOp, `${backend}:${op}`, durMs);
	recordColdOrWarm(acc, ev.tid, backend, durMs);
	if (outcome === 'cancelled' || outcome === 'stale') {
		acc.cancelledJobs++;
		acc.wastedWorkerMs += durMs;
	}
	mergeAggEntries(acc.rules, args.rules);
	mergeAggEntries(acc.compilerRpc, args.compilerRpc);
	acc.outliers.push({ name: `worker.job:${op} (${outcome})`, offsetMs, durMs: round(durMs) });
}

function recordSpecialEvent(acc, ev, durMs, offsetMs) {
	if (ev.cat === 'v8.gc') {
		acc.gcDurations.push(durMs);
		acc.phaseTotals.set('v8.gc', (acc.phaseTotals.get('v8.gc') ?? 0) + durMs);
		return true;
	}
	if (ev.name === 'scheduler.cancelDrain') {
		acc.cancelDrains.push(durMs);
		return true;
	}
	if (ev.name === 'findComponentsInFile' && ev.cat === 'analyzer.file') {
		const file = String(ev.args?.file ?? 'unknown');
		addAgg(acc.slowFiles, file, { calls: 1, totalMs: durMs, maxMs: durMs });
		acc.outliers.push({ name: `file:${file}`, offsetMs, durMs: round(durMs) });
		return true;
	}
	return false;
}

function recordCliDiagnostics(acc, ev, durMs, offsetMs) {
	const args = ev.args ?? {};
	acc.totalJobs++;
	acc.totalWorkerMs += durMs;
	pushMap(acc.byOperation, 'cli.diagnostics', durMs);
	recordColdOrWarm(acc, ev.tid, 'cli', durMs);
	mergeAggEntries(acc.rules, args.rules);
	mergeAggEntries(acc.compilerRpc, args.compilerRpc);
	acc.outliers.push({
		name: `cli.diagnostics:${String(args.file ?? 'unknown')}`,
		offsetMs,
		durMs: round(durMs),
	});
}

function recordCompleteEvent(acc, ev, baseTs) {
	if (typeof ev.dur !== 'number') {
		return;
	}
	const durMs = ev.dur / 1000;
	const offsetMs = round((ev.ts - baseTs) / 1000);
	if (recordSpecialEvent(acc, ev, durMs, offsetMs)) {
		return;
	}
	if (isTrackedPhase(ev.name)) {
		acc.phaseTotals.set(ev.name, (acc.phaseTotals.get(ev.name) ?? 0) + durMs);
	}
	if (ev.name === 'worker.job') {
		recordWorkerJob(acc, ev, durMs, offsetMs);
	} else if (ev.name === 'cli.diagnostics') {
		recordCliDiagnostics(acc, ev, durMs, offsetMs);
	} else if (ev.cat === 'lsp') {
		pushMap(acc.byOperation, ev.name, durMs);
		acc.outliers.push({
			name: `${ev.name} (${String(ev.args?.outcome ?? 'ok')})`,
			offsetMs,
			durMs: round(durMs),
		});
	}
}

function mapStats(map) {
	const result = {};
	for (const [key, list] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		result[key] = stats(list);
	}
	return result;
}

export function summarizeTrace(inputPath, { outFile } = {}) {
	const { traceFile, mergeInfo, traceEvents } = loadTraceEvents(inputPath, outFile);
	const { baseTs, durationMs } = computeTimeBounds(traceEvents);
	const acc = createAccumulator();
	for (const ev of traceEvents) {
		if (ev.ph === 'M') {
			recordMetaEvent(acc, ev);
		} else if (ev.ph === 'C') {
			recordCounterEvent(acc, ev);
		} else if (ev.ph === 'X') {
			recordCompleteEvent(acc, ev, baseTs);
		}
	}
	const phases = [...acc.phaseTotals.entries()]
		.map(([phase, totalMs]) => ({
			phase,
			totalMs: round(totalMs),
			sharePct: acc.totalWorkerMs > 0 ? round((totalMs / acc.totalWorkerMs) * 100) : 0,
		}))
		.sort((a, b) => b.totalMs - a.totalMs);
	return {
		traceFile,
		shardCount: mergeInfo.shardCount,
		eventCount: traceEvents.length,
		malformedLines: mergeInfo.malformedLines,
		durationMs,
		backends: [...acc.backends],
		nativeChildPids: [...acc.nativeChildPids],
		workers: acc.workers,
		peakHeapMb: round(acc.peakHeapMb),
		peakRssMb: round(acc.peakRssMb),
		gc: stats(acc.gcDurations),
		operations: mapStats(acc.byOperation),
		backendOperations: mapStats(acc.byBackendOp),
		coldVsWarm: { cold: stats(acc.cold), warm: stats(acc.warm) },
		phases,
		cancellation: {
			drainMs: stats(acc.cancelDrains),
			cancelledJobs: acc.cancelledJobs,
			totalJobs: acc.totalJobs,
			wastedWorkRatio: acc.totalWorkerMs > 0 ? round(acc.wastedWorkerMs / acc.totalWorkerMs) : 0,
			wastedWorkerMs: round(acc.wastedWorkerMs),
			totalWorkerMs: round(acc.totalWorkerMs),
		},
		topRules: topAgg(acc.rules, 10),
		topFiles: topAgg(acc.slowFiles, 10),
		topCompilerRpc: topAgg(acc.compilerRpc, 10),
		worstOutliers: acc.outliers.sort((a, b) => b.durMs - a.durMs).slice(0, 10),
	};
}

function appendAggSection(lines, title, items, pad) {
	if (items.length === 0) {
		return;
	}
	lines.push(`\n${title}:`);
	for (const item of items) {
		lines.push(
			`  ${item.name.padEnd(pad)} total=${item.totalMs} ms calls=${item.calls} max=${item.maxMs} ms`,
		);
	}
}

function appendOverviewLines(lines, report) {
	lines.push(`Trace: ${report.traceFile}`);
	lines.push(
		`Shards: ${report.shardCount} | Events: ${report.eventCount} | Malformed lines: ${report.malformedLines} | Duration: ${report.durationMs} ms`,
	);
	lines.push(
		`Backends: ${report.backends.join(', ') || 'none'} | Native TS 7.1 PIDs: ${report.nativeChildPids.join(', ') || 'none'} | Peak Heap/RSS: ${report.peakHeapMb} / ${report.peakRssMb} MB`,
	);
	if (report.gc.count > 0) {
		lines.push(
			`V8 GC: ${report.gc.count} pauses, total ${report.gc.total} ms (p50 ${report.gc.p50} ms, p95 ${report.gc.p95} ms, max ${report.gc.max} ms)`,
		);
	}
}

function formatReport(report) {
	const lines = [];
	appendOverviewLines(lines, report);
	lines.push('\nOperations (ms):');
	for (const [op, s] of Object.entries(report.operations)) {
		lines.push(
			`  ${op.padEnd(26)} n=${String(s.count).padEnd(4)} p50=${s.p50} p95=${s.p95} p99=${s.p99} max=${s.max}`,
		);
	}
	lines.push('\nCold vs. Warm worker jobs (ms):');
	for (const label of ['cold', 'warm']) {
		const s = report.coldVsWarm[label];
		lines.push(
			`  ${label.padEnd(10)} n=${String(s.count).padEnd(4)} p50=${s.p50} p95=${s.p95} p99=${s.p99} max=${s.max}`,
		);
	}
	const c = report.cancellation;
	lines.push('\nCancellation & Wasted Work:');
	lines.push(
		`  Drain (ms): n=${c.drainMs.count} p50=${c.drainMs.p50} p95=${c.drainMs.p95} max=${c.drainMs.max}`,
	);
	lines.push(
		`  Wasted work: ${c.cancelledJobs}/${c.totalJobs} jobs, ${c.wastedWorkerMs}/${c.totalWorkerMs} ms (${round(c.wastedWorkRatio * 100)}%)`,
	);
	if (report.phases.length > 0) {
		lines.push('\nPhase Share (% of worker job time):');
		for (const p of report.phases) {
			lines.push(`  ${p.phase.padEnd(42)} ${String(p.totalMs).padStart(8)} ms (${p.sharePct}%)`);
		}
	}
	appendAggSection(lines, 'Top Slow Rules', report.topRules, 38);
	appendAggSection(lines, 'Top Slow Files (findComponentsInFile)', report.topFiles, 42);
	appendAggSection(lines, 'Top Compiler RPC Methods', report.topCompilerRpc, 32);
	if (report.worstOutliers.length > 0) {
		lines.push('\nWorst Outliers (Perfetto timeline offset):');
		for (const o of report.worstOutliers) {
			lines.push(
				`  @${String(o.offsetMs).padStart(9)} ms  ${String(o.durMs).padStart(8)} ms  ${o.name}`,
			);
		}
	}
	return lines.join('\n');
}

function main() {
	const args = process.argv.slice(2);
	let outFile;
	let json = false;
	const positional = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out') {
			outFile = args[++i];
		} else if (args[i] === '--json') {
			json = true;
		} else {
			positional.push(args[i]);
		}
	}
	const target = positional[0];
	if (!target) {
		console.error(
			'Usage: node scripts/summarize-trace.mjs <trace-dir-or-json> [--out <trace.json>] [--json]',
		);
		process.exit(1);
	}
	const report = summarizeTrace(target, { outFile });
	console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	main();
}
