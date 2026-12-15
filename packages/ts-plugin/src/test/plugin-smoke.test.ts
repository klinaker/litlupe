import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import ts from 'typescript';
import { vi, describe, expect, it, onTestFinished } from 'vitest';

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

function openLanguageService(text: string) {
	const { program, filePath } = makeProgram(text);
	const info = makeFakeInfo(program);
	info.languageService = ts.createLanguageService({
		...ts.sys,
		useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
		getCompilationSettings: () => program.getCompilerOptions(),
		getScriptFileNames: () => [filePath],
		getScriptVersion: () => '1',
		getScriptSnapshot(file) {
			const source = ts.sys.readFile(file);
			return source == null ? undefined : ts.ScriptSnapshot.fromString(source);
		},
		getDefaultLibFileName: ts.getDefaultLibFilePath,
	});
	const service = pluginModuleFactory({ typescript: ts }).create(info);
	onTestFinished(() => service.dispose());
	return { service, filePath };
}

describe('ts-plugin CJS bridge', () => {
	it('rejects dynamic tag names and edits only literal references to their virtual spelling', () => {
		const text = [
			'const n = "widget";',
			'html`<x-${n}></x-${n}>`;',
			'html`<x-__0_></x-__0_>`; "x-__0_";',
		].join('\n');
		const { service, filePath } = openLanguageService(text);
		const dynamic = text.indexOf('x-${n}') + 1;
		expect.soft(service.getRenameInfo(filePath, dynamic, {}).canRename).toBe(false);
		expect.soft(service.findRenameLocations(filePath, dynamic, false, false, {}) ?? []).toEqual([]);
		const literal = text.indexOf('x-__0_') + 1;
		const edits = service.findRenameLocations(filePath, literal, false, false, {}) ?? [];
		let result = text;
		for (const { textSpan } of edits.toSorted((a, b) => b.textSpan.start - a.textSpan.start)) {
			result =
				result.slice(0, textSpan.start) +
				'x-renamed' +
				result.slice(textSpan.start + textSpan.length);
		}
		expect(result).toBe(text.replace('<x-__0_></x-__0_>', '<x-renamed></x-renamed>'));
	});

	it('keeps disjoint TypeScript rename references and gives overlapping spans to Lit', () => {
		const text = [
			'class Foo extends HTMLElement {}',
			'interface HTMLElementTagNameMap { "x-foo": Foo }',
			'customElements.define("x-foo", Foo);',
			'type Also = HTMLElementTagNameMap["x-foo"];',
			'html`<x-foo></x-foo>`;',
		].join('\n');
		const { service, filePath } = openLanguageService(text);
		const spans = Array.from(text.matchAll(/x-foo/g), (m) => ({ start: m.index, length: 5 }));
		for (const origin of [0, 3, 4]) {
			const edits = service.findRenameLocations(
				filePath,
				spans[origin].start + 1,
				false,
				false,
				{},
			);
			// Only the native rename from the map key also finds the indexed access.
			const expected = origin === 0 ? spans : spans.filter((_, index) => index !== 2);
			expect
				.soft(edits?.map((edit) => edit.textSpan).sort((a, b) => a.start - b.start))
				.toEqual(expected);
		}
	});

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

it('isolates shared config and explicit overrides across two services in one tsserver', async () => {
	const plugin = pluginModuleFactory({ typescript: ts });

	function open(strict: boolean) {
		const { program, filePath } = makeProgram(
			'const t=html`<unknown-element-x></unknown-element-x>`;',
		);
		const cwd = dirname(filePath);
		const file = join(cwd, '.litluperc.json');
		writeFileSync(file, JSON.stringify({ strict }));
		const info = makeFakeInfo(program, { strict: !strict });
		info.project.getCurrentDirectory = () => cwd;
		const service = plugin.create(info);
		onTestFinished(() => service.dispose?.());
		return {
			file,
			unknown: () =>
				service
					.getSemanticDiagnostics(filePath)
					.some((d) =>
						ts.flattenDiagnosticMessageText(d.messageText, ' ').includes('unknown-element-x'),
					),
		};
	}

	const a = open(true),
		b = open(false);
	expect([a.unknown(), b.unknown()]).toEqual([true, false]);
	plugin.onConfigurationChanged?.({ strict: false });
	expect([a.unknown(), b.unknown()]).toEqual([false, false]);
	plugin.onConfigurationChanged?.({});
	expect([a.unknown(), b.unknown()]).toEqual([true, false]);
	writeFileSync(b.file, '{"strict":true}');
	await vi.waitFor(() => expect(b.unknown()).toBe(true), { timeout: 4000 });
	writeFileSync(a.file, '{"rules":{"unknown":"invalid"}}');
	await new Promise((resolve) => setTimeout(resolve, 600));
	expect(a.unknown()).toBe(true);
	writeFileSync(a.file, '{"strict":false}');
	await vi.waitFor(() => expect(a.unknown()).toBe(false), { timeout: 4000 });
});

it('keeps the language service active if the shared log directory is unavailable', () => {
	const { program, filePath } = makeProgram('const view = html`<other-widget></other-widget>`;');
	const cwd = dirname(filePath);
	writeFileSync(
		join(cwd, '.litluperc.json'),
		JSON.stringify({ cwd: 'missing', logging: 'debug', strict: true }),
	);
	const info = makeFakeInfo(program);
	info.project.getCurrentDirectory = () => cwd;
	info.project.projectService.logger.msg = vi.fn();
	info.project.projectService.logger.info = vi.fn();
	const service = pluginModuleFactory({ typescript: ts }).create(info);
	onTestFinished(() => service.dispose?.());
	expect(
		service
			.getSemanticDiagnostics(filePath)
			.some((diagnostic) =>
				ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').includes('other-widget'),
			),
	).toBe(true);
	expect(info.project.projectService.logger.info).toHaveBeenCalledWith(
		expect.stringContaining('litlupe.log'),
	);
});
it('returns one file change for both Lit declaration edits through the CJS bridge', () => {
	const text = 'import "./widget.js"; html`<x-widget .numItems=${42}></x-widget>`;';
	const { filePath, program } = makeProgram(text);
	const dir = dirname(filePath);
	const fileName = join(dir, 'widget.ts');
	const lit = join(dir, 'node_modules', 'lit');
	mkdirSync(lit, { recursive: true });
	writeFileSync(join(lit, 'index.d.ts'), 'export class LitElement extends HTMLElement {}');
	writeFileSync(
		join(lit, 'decorators.d.ts'),
		'export declare const customElement:any, property:any;',
	);
	const source = [
		'import {LitElement} from "lit";',
		'import {customElement} from "lit/decorators.js";',
		'@customElement("x-widget")',
		'export class Widget extends LitElement {}',
	].join('\n');
	writeFileSync(fileName, source);
	const info = makeFakeInfo(ts.createProgram([filePath, fileName], program.getCompilerOptions()), {
		strict: true,
	});
	info.languageService.getCodeFixesAtPosition = () => [];
	const service = pluginModuleFactory({ typescript: ts }).create(info);
	const start = text.indexOf('numItems');
	const fixes = service.getCodeFixesAtPosition(filePath, start, start + 8, [], {}, {});
	const fix = fixes.find(
		(f) => f.description === "Add reactive property 'numItems: number' to Widget",
	);
	expect(fix?.changes).toEqual([
		{
			fileName,
			textChanges: [
				{ span: { start: source.indexOf('customElement'), length: 0 }, newText: 'property, ' },
				{
					span: { start: source.length - 1, length: 0 },
					newText:
						'\n  @property({ attribute: false })\n  accessor numItems: number | undefined;\n',
				},
			],
		},
	]);
});
