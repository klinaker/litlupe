import { readFileSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { AnalysisEngine } from '../lib/analysis-engine.js';

// Warm analysis only: inspect the resulting CPU profile in DevTools. No debounce or LSP transport.
const [projectArg, fileArg, profileArg] = process.argv.slice(2);
if (!projectArg || !fileArg || !profileArg) {
	throw new Error('Usage: node scripts/profile-analysis.mjs PROJECT FILE OUTPUT.cpuprofile');
}
const file = path.resolve(fileArg),
	uri = pathToFileURL(file).href;
const original = readFileSync(file, 'utf8');
const tag = /<[a-z][\w-]*/i.exec(original);
const prefix = original.slice(0, tag ? tag.index + tag[0].length - 1 : original.length).split('\n');
const position = { line: prefix.length - 1, character: prefix.at(-1).length };
const document = { uri, version: 1, languageId: 'typescript', text: original };
const engine = new AnalysisEngine(
	path.join(path.resolve(projectArg), 'tsconfig.json'),
	() => {},
	'automatic',
	(reason) => {
		throw new Error(reason);
	},
);
const run = (operation, params) =>
	engine.run(operation, params, [document], { strict: true, logging: 'off' }, () => false);
const session = new Session();
const post = (method) =>
	new Promise((resolve, reject) =>
		session.post(method, (error, result) => (error ? reject(error) : resolve(result))),
	);
try {
	console.error('[profile] warming Project');
	run('diagnostics', { uri });
	session.connect();
	await post('Profiler.enable');
	await post('Profiler.start');
	for (let i = 0; i < 5; i++) {
		document.version++;
		document.text = original + `\n// ${i}`;
		run('diagnostics', { uri });
		run('completion', { textDocument: { uri }, position });
		run('hover', { textDocument: { uri }, position });
	}
	const { profile } = await post('Profiler.stop');
	writeFileSync(profileArg, JSON.stringify(profile));
	console.error(`[profile] wrote five edit/completion/hover cycles to ${profileArg}`);
} finally {
	session.disconnect();
	engine.dispose();
}
