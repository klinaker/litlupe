import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { readConfig, mergeConfig, makeConfig } from '../../lib/config.js';
import schema from '../../lib/config.schema.json' with { type: 'json' };
import { ALL_RULE_IDS } from '../lib/analyze/litlupe-config.js';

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
