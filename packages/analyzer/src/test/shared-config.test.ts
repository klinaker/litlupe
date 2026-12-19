import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { readConfig, mergeConfig, makeConfig, readTsConfig } from '../../lib/config.js';
import schema from '../../lib/config.schema.json' with { type: 'json' };
import { ALL_RULE_IDS } from '../lib/analyze/litlupe-config.js';
import { resolveCliInputs } from '../lib/analyze/typescript6-compiler.js';

function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'lit-config-'));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const nested = join(root, 'nested');
	mkdirSync(nested);
	mkdirSync(join(root, '.git'));
	const write = (settings: unknown, dir = root) =>
		writeFileSync(join(dir, '.litluperc.json'), JSON.stringify(settings));
	return { root, nested, write };
}

it('publishes schema fields and rule names matching makeConfig', () => {
	expect(Object.keys(schema.properties).sort()).toEqual(
		[...Object.keys(makeConfig()), '$schema', 'compilerBackend'].sort(),
	);
	expect(schema.properties.rules.propertyNames.enum).toEqual(ALL_RULE_IDS);
});

it('marks the legacy boolean binding rule as deprecated and still validates its severity', () => {
	const { write, root } = fixture();
	const rule = 'no-invalid-boolean-binding';
	expect(schema.properties.rules.properties?.[rule]?.deprecated).toBe(true);
	write({ rules: { [rule]: ['off'] } });
	expect(readConfig(root).rules).toEqual({ [rule]: ['off'] });
	write({ rules: { [rule]: 'fatal' } });
	expect(() => readConfig(root)).toThrow(rule);
});

it('reads one file within the boundary, resolves paths and preserves explicit false and off', () => {
	const { write, nested, root } = fixture();
	write({
		strict: true,
		globalTags: ['x-first'],
		customHtmlData: ['data.json'],
		rules: { 'no-unknown-event': 'error' },
	});
	expect(readConfig(nested, nested)).toEqual({});
	expect(readConfig(nested, relative(process.cwd(), nested))).toEqual({});
	const shared = readConfig(nested);
	expect(shared.customHtmlData).toEqual([join(root, 'data.json')]);
	expect(mergeConfig({ strict: true }, { strict: undefined })).toEqual({ strict: true });
	const result = makeConfig(
		mergeConfig({ rules: { 'no-missing-import': 'warn' } }, shared, {
			strict: false,
			globalTags: [],
			rules: { 'no-unknown-event': 'off' },
		}),
	);
	expect(result.strict).toBe(false);
	expect(result.rules['no-unknown-event']).toBe('off');
	expect(result.rules['no-missing-import']).toBe('warn');
	expect(result.globalTags).toEqual([]);
	write({ strict: false }, nested);
	expect(readConfig(nested)).toEqual({ strict: false });
});
it('rejects unknown fields, rules, severities and backends with the file and cause', () => {
	const { write, root } = fixture();
	for (const [settings, field] of [
		[{ typo: true }, 'typo'],
		[{ rules: { typo: 'warn' } }, 'typo'],
		[{ rules: { 'no-unknown-event': 'fatal' } }, 'no-unknown-event'],
		[{ compilerBackend: 'native' }, 'compilerBackend'],
	] as const) {
		write(settings);
		expect(() => readConfig(root)).toThrow(join(root, '.litluperc.json'));
		expect(() => readConfig(root)).toThrow(field);
	}
});
it('applies shared CLI rules, explicit switches, disable and malformed file errors', () => {
	const { write, nested } = fixture();
	writeFileSync(join(nested, 'app.ts'), 'const view=html`<other-widget></other-widget>`');
	const run = (...args: string[]) =>
		spawnSync(process.execPath, [resolve('cli.js'), 'app.ts', ...args], {
			cwd: nested,
			encoding: 'utf8',
		});
	write({ rules: { 'no-unknown-tag-name': 'error' } });
	expect(run().status).toBe(1);
	expect(run('--rules.no-unknown-tag-name=off').status).toBe(0);
	write({ rules: { 'no-unknown-tag-name': 'error' }, disable: true });
	expect(run().status).toBe(0);
	write({ badSetting: 1 });
	const failed = run();
	expect(failed.status).toBe(1);
	expect(failed.stderr).toMatch(/\.litluperc\.json.*badSetting/);
});

it('prefers TypeScript 7.1 for standalone globs and preserves inherited plugin settings', () => {
	const { root, nested, write } = fixture();
	writeFileSync(join(nested, 'app.js'), 'const view = html`<other-widget></other-widget>`;');
	const run = () =>
		spawnSync(process.execPath, [resolve('cli.js'), 'app.js', '*.js', '--debug'], {
			cwd: nested,
			encoding: 'utf8',
		});

	const standalone = run();
	expect(standalone.stdout).toContain('Using TypeScript 7.1');
	expect(standalone.stdout).toContain('Found 0 problems in 1 file');
	expect(standalone.status).toBe(0);

	writeFileSync(
		join(root, 'ancestor.json'),
		'{"compilerOptions":{"plugins":[{"name":"unrelated"}]}}',
	);
	writeFileSync(
		join(root, 'base.json'),
		JSON.stringify({
			extends: './ancestor.json',
			compilerOptions: {
				plugins: [{ name: '@litlupe/ts-plugin', rules: { 'no-unknown-tag-name': 'error' } }],
			},
		}),
	);
	writeFileSync(join(root, 'tsconfig.json'), '{"extends":"./base.json","include":["other.ts"]}');
	const inherited = run();
	expect(inherited.stdout).toContain('Using TypeScript 7.1');
	expect(inherited.stdout).toContain('Unknown tag <other-widget>');
	expect(inherited.status).toBe(1);

	write({ rules: { 'no-unknown-tag-name': 'off' } });
	expect(run().status).toBe(0);
});

it('keeps declaration order and custom extensions when a declaration is selected', () => {
	const { root } = fixture();
	const config = join(root, 'tsconfig.json');
	const declarations = ['z.d.ts', 'a.d.ts', 'assets.d.properties.ts', 'x.d.mts', 'y.d.cts'];
	writeFileSync(config, JSON.stringify({ files: [...declarations, 'other.ts'] }));
	const view = join(root, 'view.ts');
	const { rootNames } = resolveCliInputs([view, join(root, 'a.d.ts')], config);
	// Reordering overloads can change the return type of a binding.
	expect(rootNames).toEqual([...declarations.map((file) => join(root, file)), view]);
});

it.each([
	['esnext', '7.1'],
	['es5', '6'],
])('uses project declarations for focused CLI checks targeting %s', (target, version) => {
	const { root, nested } = fixture();
	writeFileSync(
		join(root, 'tsconfig.json'),
		JSON.stringify({ compilerOptions: { target }, include: ['*.ts'] }),
	);
	writeFileSync(
		join(root, 'messages.d.ts'),
		"declare module '*.properties' { export default function t(key: string): string; }",
	);
	writeFileSync(join(root, 'other.ts'), 'html`<other-widget></other-widget>`;');
	writeFileSync(
		join(nested, 'example.ts'),
		`import t from './messages.properties';
		declare const enabled: boolean;
		const action = enabled ? { label: t('loading') } : undefined;
		export const view = html\`<input .value=\${action?.label} />\`;`,
	);
	const result = spawnSync(
		process.execPath,
		[resolve('cli.js'), 'example.ts', '--strict', '--debug'],
		{
			cwd: nested,
			encoding: 'utf8',
		},
	);
	expect(result.stdout).toContain(`Using TypeScript ${version}`);
	expect(result.stdout).toContain('Analyzing 1 file...');
	expect(result.stdout).toMatch(/action\?\.label.*no-incompatible-type-binding/s);
	expect(result.stdout).not.toContain('other-widget');
	expect(result.status).toBe(1);
});

it('uses TypeScript 6 when TypeScript 7.1 rejects the project options', () => {
	const { root, write } = fixture();
	writeFileSync(join(root, 'tsconfig.json'), '{"compilerOptions":{"target":"es5"}}');
	writeFileSync(join(root, 'app.ts'), 'const view = html`<other-widget></other-widget>`;');
	write({ rules: { 'no-unknown-tag-name': 'error' } });
	const result = spawnSync(process.execPath, [resolve('cli.js'), 'app.ts', '--debug'], {
		cwd: root,
		encoding: 'utf8',
	});
	expect(result.stdout).toMatch(/TypeScript 7\.1 unavailable: .*target/);
	expect(result.stdout).toContain('Using TypeScript 6');
	expect(result.stdout).toContain('Unknown tag <other-widget>');
	expect(result.status).toBe(1);
});

it('tracks effective multiple extends, including missing and malformed configs', () => {
	const { root, nested } = fixture();
	const leaf = join(nested, 'tsconfig.json');
	const base = join(root, 'base.json');
	const last = join(root, 'last.json');
	const config = (strict: boolean) =>
		JSON.stringify({ compilerOptions: { plugins: [{ name: 'ts-lit-plugin', strict }] } });
	const read = () => readTsConfig(leaf).plugin;
	expect(read()).toBeUndefined();
	writeFileSync(leaf, '{"extends":["../base","../last.json"],}');
	writeFileSync(base, config(true));
	expect(read()?.strict).toBe(true);
	expect([...readTsConfig(leaf).files.keys()]).toEqual(expect.arrayContaining([base, last, leaf]));
	writeFileSync(last, config(false));
	expect(read()?.strict).toBe(false);
	writeFileSync(last, '{"compilerOptions":');
	expect(read()?.strict).toBe(true);
	writeFileSync(leaf, '{"extends":"../base","compilerOptions":{"plugins":[]}}');
	expect(read()).toBeUndefined();
	expect(readTsConfig(leaf).files.has(last)).toBe(false);
});

it('resolves inherited legacy rules before shared and explicit CLI overrides on TS6 fallback', () => {
	const { root, write } = fixture();
	writeFileSync(
		join(root, 'tsconfig.json'),
		'{"extends":"./base","compilerOptions":{"target":"es5"}}',
	);
	writeFileSync(
		join(root, 'base.json'),
		'{"compilerOptions":{"plugins":[{"name":"ts-lit-plugin","rules":{"no-unknown-tag-name":"error"}}]}}',
	);
	writeFileSync(join(root, 'app.ts'), 'html`<other-widget></other-widget>`;');
	const run = (...args: string[]) =>
		spawnSync(process.execPath, [resolve('cli.js'), 'app.ts', '--debug', ...args], {
			cwd: root,
			encoding: 'utf8',
		});
	const inherited = run();
	expect(inherited.stdout).toContain('Using TypeScript 6');
	expect(inherited.stdout).toContain('Unknown tag <other-widget>');
	expect(inherited.status).toBe(1);
	write({ rules: { 'no-unknown-tag-name': 'off' } });
	expect(run().status).toBe(0);
	const override = run('--rules.no-unknown-tag-name', 'error');
	expect(override.status).toBe(1);
	expect(override.stdout).toContain('Unknown tag <other-widget>');
});
