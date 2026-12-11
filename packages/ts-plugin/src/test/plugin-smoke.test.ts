import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { join } from 'path';
import ts from 'typescript';
import { describe, expect, it, onTestFinished } from 'vitest';

const require = createRequire(import.meta.url);

// The TS server loads plugins via `require()` and expects a function, so this loads the committed
// CJS bridge (`index.cjs`) the way the server does — including its `require(esm)` hop to the
// ESM `lib/index.js` build.
const pluginModuleFactory = require('../../index.cjs') as (options: {
	typescript: typeof ts;
}) => tsServer.server.PluginModule;

function makeFakeInfo(
	program: ts.Program,
	config: Record<string, unknown> = {},
): tsServer.server.PluginCreateInfo {
	return {
		languageService: {
			getProgram: () => program,
			getSemanticDiagnostics: () => [],
		} as unknown as ts.LanguageService,
		project: {
			getCurrentDirectory: () => process.cwd(),
			getCompilerOptions: () => ({}),
			getCancellationToken: () => undefined,
			projectService: {
				logger: {} as tsServer.server.Logger,
			},
		} as unknown as tsServer.server.Project,
		config: config as tsServer.server.PluginCreateInfo['config'],
		log: () => undefined,
	} as unknown as tsServer.server.PluginCreateInfo;
}

function makeProgram(source: string): { program: ts.Program; filePath: string } {
	const dir = mkdtempSync(join(tmpdir(), 'ts-plugin-test-'));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	const filePath = join(dir, 'test.ts');
	writeFileSync(filePath, source);

	const program = ts.createProgram([filePath], {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.NodeNext,
		moduleResolution: ts.ModuleResolutionKind.NodeNext,
		strict: true,
	});

	return { program, filePath };
}

describe('ts-plugin CJS bridge', () => {
	it('loads the plugin through the bridge and decorates a language service', () => {
		const { program, filePath } = makeProgram('const x: number = 1;');

		const pluginModule = pluginModuleFactory({ typescript: ts });
		const info = makeFakeInfo(program);
		const decorated = pluginModule.create(info);

		expect(decorated).not.toBe(info.languageService);
		expect(Reflect.has(decorated, Symbol.for('__tsHtmlPlugin__'))).toBe(true);
		expect(typeof decorated.getSemanticDiagnostics).toBe('function');
		expect(typeof decorated.getCompletionsAtPosition).toBe('function');
		expect(typeof decorated.getQuickInfoAtPosition).toBe('function');
		expect(typeof decorated.getDefinitionAndBoundSpan).toBe('function');
		expect(typeof decorated.findRenameLocations).toBe('function');
		expect(typeof decorated.getCodeFixesAtPosition).toBe('function');

		expect(decorated.getSemanticDiagnostics(filePath)).toEqual([]);
	});

	it('avoids duplicate diagnostics when the upstream Lit plugin loaded first', () => {
		const { program } = makeProgram('');
		const info = makeFakeInfo(program);
		Object.assign(info.languageService, { [Symbol.for('__tsHtmlPlugin__')]: {} });

		const plugin = pluginModuleFactory({ typescript: ts });
		expect(plugin.create(info)).toBe(info.languageService);
	});

	it('reports diagnostics for lit-html templates through the decorated service', () => {
		const { program, filePath } = makeProgram(
			[
				'const html = (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values);',
				'const t = html`<unknown-element-x></unknown-element-x>`;',
			].join('\n'),
		);

		const pluginModule = pluginModuleFactory({ typescript: ts });
		const info = makeFakeInfo(program, { rules: { 'no-unknown-tag-name': true } });
		const decorated = pluginModule.create(info);

		const diagnostics = decorated.getSemanticDiagnostics(filePath) as ts.Diagnostic[];
		const text = diagnostics
			.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '))
			.join('\n');
		expect(text).toContain('Unknown tag <unknown-element-x>');
	});
});
