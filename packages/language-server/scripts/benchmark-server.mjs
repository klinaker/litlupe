import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Usage: node scripts/benchmark-server.mjs [--backend automatic|typescript6] [--trace <dir>] PROJECT FILE [PEER_FILE ...]
// Files stay untouched: all mutations are LSP buffer overlays.
const args = process.argv.slice(2);
let compilerBackend = 'automatic';
let traceDir = process.env.LITLUPE_TRACE;
while (args[0]?.startsWith('--')) {
	const flag = args.shift();
	if (flag === '--backend') {
		compilerBackend = args.shift();
	} else if (flag === '--trace') {
		traceDir = args.shift();
	} else {
		throw new Error(`Unknown option: ${flag}`);
	}
}
if (!['automatic', 'typescript6'].includes(compilerBackend)) {
	throw new Error('--backend must be automatic or typescript6');
}
const [projectArg, fileArg, ...peerArgs] = args;
if (!projectArg || !fileArg) {
	throw new Error(
		'Usage: node scripts/benchmark-server.mjs [--backend automatic|typescript6] [--trace <dir>] PROJECT FILE [PEER_FILE ...]',
	);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const {
	createMessageConnection,
	StreamMessageReader,
	StreamMessageWriter,
} = require('vscode-jsonrpc/node');
const script = process.env.LITLUPE_SERVER_SCRIPT ?? path.join(root, 'lib/cli.js');
const spawnStart = performance.now();
const child = spawn(
	process.execPath,
	[
		...(process.env.LITLUPE_CPU_PROFILE
			? ['--cpu-prof', '--cpu-prof-dir=' + process.env.LITLUPE_CPU_PROFILE]
			: []),
		...(process.env.LITLUPE_PRELOAD ? ['--require', process.env.LITLUPE_PRELOAD] : []),
		script,
		'--stdio',
	],
	{
		stdio: 'pipe',
		env: {
			...process.env,
			LITLUPE_PERFORMANCE: '1',
			...(traceDir ? { LITLUPE_TRACE: traceDir } : {}),
		},
	},
);
const exit = once(child, 'exit');
// process.memoryUsage().rss includes Node workers, but excludes the native API child.
let maxNativeRssMb = 0,
	maxCombinedRssMb = 0,
	memorySamplingError,
	sampling = false;
const sampleMemory = () => {
	if (sampling || memorySamplingError) {
		return;
	}
	sampling = true;
	try {
		execFile('ps', ['-axo', 'pid=,ppid=,rss=,command='], (error, output) => {
			sampling = false;
			if (error) {
				memorySamplingError = error.message;
				return;
			}
			const processes = output
				.trim()
				.split('\n')
				.map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
				.filter(Boolean);
			const nativeRss =
				processes
					.filter((row) => Number(row[2]) === child.pid && /typescript-.*\/lib\/tsc\b/.test(row[4]))
					.reduce((sum, row) => sum + Number(row[3]), 0) / 1024;
			const nodeRss =
				Number(processes.find((row) => Number(row[1]) === child.pid)?.[3] ?? 0) / 1024;
			maxNativeRssMb = Math.max(maxNativeRssMb, nativeRss);
			maxCombinedRssMb = Math.max(maxCombinedRssMb, nodeRss + nativeRss);
		});
	} catch (error) {
		sampling = false;
		memorySamplingError = error.message;
	}
};
const memoryTimer = setInterval(sampleMemory, 100);
sampleMemory();
child.stderr.on('data', (data) => process.stderr.write(data));
const client = createMessageConnection(
	new StreamMessageReader(child.stdout),
	new StreamMessageWriter(child.stdin),
);
const pending = new Map();
const published = new Map();
const logs = [];
client.onNotification('window/logMessage', (message) => logs.push(message));
client.onNotification('textDocument/publishDiagnostics', (params) => {
	const key = `${params.uri}:${params.version}`;
	published.set(key, params);
	pending.get(key)?.(params);
	pending.delete(key);
});
client.listen();

function diagnostics(uri, version) {
	const key = `${uri}:${version}`;
	if (published.has(key)) {
		return Promise.resolve(published.get(key));
	}
	return new Promise((resolve) => pending.set(key, resolve));
}

const timeout = setTimeout(() => {
	console.error('Benchmark timed out', logs.slice(-5));
	clearInterval(memoryTimer);
	child.kill();
	process.exitCode = 1;
}, 180_000);

function summary(values) {
	if (values.length === 0) {
		return { median: 0, p95: 0, max: 0 };
	}
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return {
		median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
		p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
		max: sorted.at(-1),
	};
}

const file = path.resolve(fileArg);
const uri = pathToFileURL(file).href;
const original = readFileSync(file, 'utf8');
// Add a self-contained Lit template with an unknown DOM property, independent of project naming.
const invalid = original + '\nhtml`<div .litbenchmarkinvalidproperty=${true}></div>`;\n';
let version = 0;
const tag = /<[a-z][\w-]*/i.exec(original);
const position = original.slice(0, tag ? tag.index + tag[0].length : original.length).split('\n');
const location = { line: position.length - 1, character: position.at(-1).length };

async function edit(text) {
	version++;
	const done = diagnostics(uri, version);
	await client.sendNotification('textDocument/didChange', {
		textDocument: { uri, version },
		contentChanges: [{ text }],
	});
	return done;
}

try {
	await client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(path.resolve(projectArg)).href,
		capabilities: {},
		initializationOptions: { compilerBackend, strict: true, logging: 'off' },
	});
	await client.sendNotification('initialized', {});
	const coldStart = performance.now();
	const initializeMs = coldStart - spawnStart;
	version++;
	await client.sendNotification('textDocument/didOpen', {
		textDocument: { uri, languageId: 'typescript', version, text: invalid },
	});
	const first = await diagnostics(uri, version);
	if (!first.diagnostics.some((d) => d.message.includes('litbenchmarkinvalidproperty'))) {
		throw new Error('Benchmark diagnostic was not produced: ' + JSON.stringify(first));
	}
	const coldFirstDiagnosticsMs = performance.now() - coldStart;
	console.error(
		`[${compilerBackend}] cold first diagnostics: ${Math.round(coldFirstDiagnosticsMs)} ms; measuring 20 edits`,
	);
	for (const peer of peerArgs) {
		const peerFile = path.resolve(peer),
			peerUri = pathToFileURL(peerFile).href;
		await client.sendNotification('textDocument/didOpen', {
			textDocument: {
				uri: peerUri,
				version: 1,
				languageId: 'typescript',
				text: readFileSync(peerFile, 'utf8'),
			},
		});
		await diagnostics(peerUri, 1);
	}
	const edits = [],
		completions = [],
		hovers = [];
	const measuredLogStart = logs.length;
	for (let i = 0; i < 20; i++) {
		const start = performance.now();
		const result = await edit(i % 2 ? invalid : original);
		edits.push(performance.now() - start);
		if (
			result.diagnostics.some((d) => d.message.includes('litbenchmarkinvalidproperty')) !==
			Boolean(i % 2)
		) {
			throw new Error('Stale diagnostics');
		}
		let t = performance.now();
		await client.sendRequest('textDocument/completion', {
			textDocument: { uri },
			position: location,
		});
		completions.push(performance.now() - t);
		t = performance.now();
		await client.sendRequest('textDocument/hover', { textDocument: { uri }, position: location });
		hovers.push(performance.now() - t);
	}
	for (let i = 0; i < 10; i++) {
		version++;
		await client.sendNotification('textDocument/didChange', {
			textDocument: { uri, version },
			contentChanges: [{ text: i === 9 ? invalid : original }],
		});
	}
	const burstStart = performance.now();
	const latest = await diagnostics(uri, version);
	if (!latest.diagnostics.some((d) => d.message.includes('litbenchmarkinvalidproperty'))) {
		throw new Error('Burst lost latest text');
	}
	const burstMs = performance.now() - burstStart;
	// Interleaved-typing / cancellation scenario: trigger diagnostics, let it start after the
	// 150 ms debounce, then interrupt with a completion request before diagnostics finishes.
	const interleavedCompletions = [];
	let interleavedCancelled = 0;
	for (let i = 0; i < 5; i++) {
		version++;
		const text = i % 2 ? invalid : original;
		await client.sendNotification('textDocument/didChange', {
			textDocument: { uri, version },
			contentChanges: [{ text }],
		});
		await new Promise((resolve) => setTimeout(resolve, 160));
		const t = performance.now();
		try {
			await client.sendRequest('textDocument/completion', {
				textDocument: { uri },
				position: location,
			});
			interleavedCompletions.push(performance.now() - t);
		} catch {
			interleavedCancelled++;
		}
	}
	const interleavedFinal = await diagnostics(uri, version);
	if (
		interleavedFinal.diagnostics.some((d) => d.message.includes('litbenchmarkinvalidproperty')) !==
		false
	) {
		throw new Error('Interleaved scenario lost final diagnostics');
	}
	const shutdownStart = performance.now();
	await client.sendRequest('shutdown');
	await client.sendNotification('exit');
	const [code] = await exit;
	if (code !== 0) {
		throw new Error('Language server exited with code ' + code);
	}
	const shutdownMs = performance.now() - shutdownStart;
	const performanceLogs = (entries) =>
		entries
			.filter((l) => l.message.startsWith('Lit performance '))
			.map((l) => JSON.parse(l.message.slice('Lit performance '.length)));
	const allTimings = performanceLogs(logs);
	const timing = performanceLogs(logs.slice(measuredLogStart));
	if (
		allTimings.some(
			(t) => t.backend !== (compilerBackend === 'automatic' ? 'typescript71' : 'typescript6'),
		)
	) {
		throw new Error('Benchmark used an unexpected Compiler backend');
	}
	const queue = logs
		.slice(measuredLogStart)
		.filter((l) => l.message.startsWith('Lit queue '))
		.map((l) => JSON.parse(l.message.slice('Lit queue '.length)));
	console.log(
		JSON.stringify(
			{
				compilerBackend,
				coldFirstDiagnosticsMs,
				latencySamplesMs: { diagnostics: edits, completion: completions, hover: hovers },
				maxNativeRssMb: memorySamplingError ? null : maxNativeRssMb,
				maxCombinedRssMb: memorySamplingError ? null : maxCombinedRssMb,
				memorySamplingError,
				phaseTimings: timing
					.filter((t) => t.operation === 'diagnostics')
					.map(({ memory, ...phases }) => phases),
				queueDelayMs: summary(
					queue.filter((l) => l.operation === 'diagnostics').map((l) => l.delay),
				),
				maxRssMb: Math.max(...allTimings.map((t) => t.memory.rss)) / 1024 / 1024,
				maxHeapMb: Math.max(...allTimings.map((t) => t.memory.heapUsed)) / 1024 / 1024,
				openFiles: 1 + peerArgs.length,
				diagnosticsMs: summary(edits),
				completionMs: summary(completions),
				hoverMs: summary(hovers),
				interleavedCompletionMs: summary(interleavedCompletions),
				interleavedCancelled,
				burstMs,
				initializeMs,
				shutdownMs,
				errors: logs.filter((l) => l.type === 1),
			},
			null,
			2,
		),
	);
} finally {
	clearTimeout(timeout);
	clearInterval(memoryTimer);
	client.dispose();
	if (child.exitCode == null) {
		child.kill();
	}
}
