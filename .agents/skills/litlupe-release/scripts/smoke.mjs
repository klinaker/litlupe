import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function install(cwd, packages) {
	process.stdout.write(`Installing ${packages.join(' ')} in ${cwd}\n`);
	writeFileSync(join(cwd, 'package.json'), '{"name":"litlupe-consumer","private":true}');
	execFileSync(
		'npm',
		[
			'install',
			'-D',
			'--ignore-scripts',
			'--no-audit',
			'--no-fund',
			'--registry=https://registry.npmjs.org/',
			'--userconfig=/dev/null',
			'--cache',
			join(cwd, '.cache'),
			...packages,
		],
		{
			cwd,
			stdio: 'inherit',
			env: { HOME: cwd, PATH: process.env.PATH, npm_config_update_notifier: 'false' },
		},
	);
}

function checkPlugin(cwd) {
	process.stdout.write('Checking the TypeScript 6 tsserver diagnostic\n');
	const file = join(cwd, 'diagnostic.ts');
	writeFileSync(
		file,
		'declare function html(s: TemplateStringsArray): string;\nconst view = html`<unknown-element-x></unknown-element-x>`;',
	);
	writeFileSync(
		join(cwd, 'tsconfig.json'),
		JSON.stringify({
			compilerOptions: {
				plugins: [{ name: '@litlupe/ts-plugin', rules: { 'no-unknown-tag-name': true } }],
			},
			files: ['diagnostic.ts'],
		}),
	);
	const input = ['open', 'semanticDiagnosticsSync']
		.map(
			(command, i) =>
				JSON.stringify({ seq: i + 1, type: 'request', command, arguments: { file } }) + '\n',
		)
		.join('');
	const output = execFileSync(
		process.execPath,
		[
			'node_modules/typescript/lib/tsserver.js',
			'--disableAutomaticTypingAcquisition',
			'--allowLocalPluginLoads',
		],
		{ cwd, input, encoding: 'utf8', timeout: 30000 },
	);
	const diagnostics = output
		.split('\n')
		.filter((line) => line.startsWith('{'))
		.map((line) => JSON.parse(line))
		.find((msg) => msg.command === 'semanticDiagnosticsSync');
	assert(
		diagnostics?.success &&
			diagnostics.body.some(
				(d) =>
					d.source === 'litlupe(no-unknown-tag-name)' &&
					d.text.includes('Unknown tag <unknown-element-x>'),
			),
		`Missing LitLupe diagnostic in ${output}`,
	);
}

function checkConsumer(cwd, versions) {
	install(cwd, [
		'typescript@6',
		...Array.from(versions, ([name, version]) => `${name}@${version}`),
	]);
	process.stdout.write('Checking ESM and CommonJS entry points and CLI success and failure\n');
	execFileSync(process.execPath, ['--input-type=module'], {
		cwd,
		input: `
		import { analyzeText } from '@litlupe/web-component-analyzer';
		import { LitLupe } from '@litlupe/analyzer';
		import { createRequire } from 'node:module';
		import assert from 'node:assert/strict';
		assert.equal(typeof analyzeText, 'function');
		assert.equal(typeof LitLupe, 'function');
		assert.equal(typeof createRequire(import.meta.url)('@litlupe/ts-plugin'), 'function');
	`,
	});
	writeFileSync(join(cwd, 'sample.ts'), 'const view = html`<div></div>`;');
	const cli = 'node_modules/.bin/litlupe';
	assert.match(
		execFileSync(cli, ['sample.ts', '--debug'], { cwd, encoding: 'utf8' }),
		/Analyzing 1 file\.\.\./,
	);
	const missing = spawnSync(cli, ['missing.ts'], { cwd, encoding: 'utf8' });
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /Input not found: missing\.ts/);
	checkPlugin(cwd);
}

function checkServer(cwd, version) {
	const server = resolve('packages/language-server');
	install(cwd, ['@litlupe/language-server']);
	assert.equal(
		execFileSync('node_modules/.bin/litlupe-lsp', ['--version'], { cwd, encoding: 'utf8' }).trim(),
		version,
	);
	process.stdout.write('Checking standalone LSP stdio on both compiler backends\n');
	cpSync(join(server, 'test/fixture/missing-import'), cwd, { recursive: true });
	const report = join(cwd, 'results.json');
	execFileSync(
		'node_modules/.bin/vitest',
		[
			'run',
			'test/stdio.test.ts',
			'-t',
			'serves Lit operations',
			'--reporter=default',
			'--reporter=json',
			`--outputFile.json=${report}`,
		],
		{
			cwd: server,
			stdio: 'inherit',
			env: {
				...process.env,
				LITLUPE_SERVER_SCRIPT: join(cwd, 'node_modules/@litlupe/language-server/lib/cli.js'),
				LITLUPE_FIXTURE_DIR: cwd,
			},
		},
	);
	assert.equal(
		JSON.parse(readFileSync(report, 'utf8')).numPassedTests,
		2,
		'Expected both stdio tests',
	);
}

export function smoke(versions) {
	const root = mkdtempSync(join(tmpdir(), 'litlupe-public-'));
	try {
		checkConsumer(mkdtempSync(join(root, 'all-')), versions);
		checkServer(mkdtempSync(join(root, 'server-')), versions.get('@litlupe/language-server'));
		process.stdout.write('Public consumer checks passed\n');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
