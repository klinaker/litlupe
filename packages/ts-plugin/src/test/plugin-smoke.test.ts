import pluginModuleFactory from '@litlupe/ts-plugin';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import ts from 'typescript';
import { vi, describe, expect, it, onTestFinished } from 'vitest';

function makeFakeInfo(
	program: ts.Program,
	config: Record<string, unknown> = {},
): ts.server.PluginCreateInfo {
	return {
		languageService: {
			getProgram: () => program,
			getSemanticDiagnostics: () => [],
		},
		project: {
			getCurrentDirectory: () => process.cwd(),
			getCompilerOptions: () => ({}),
			getCancellationToken: () => undefined,
			projectService: {
				logger: {},
			},
		},
		config,
	} as unknown as ts.server.PluginCreateInfo;
}

function openService(
	info: ts.server.PluginCreateInfo,
	plugin = pluginModuleFactory({ typescript: ts }),
) {
	const service = plugin.create(info);
	onTestFinished(() => service.dispose());
	return service;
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
	return { service: openService(info), filePath };
}

describe('tsserver plugin entry point', () => {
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

	it('decorates a language service', () => {
		const { program, filePath } = makeProgram('const x: number = 1;');

		const info = makeFakeInfo(program);
		const decorated = openService(info);

		expect(decorated).not.toBe(info.languageService);
		expect(decorated.getProgram).toBe(info.languageService.getProgram);
		expect(Reflect.has(decorated, Symbol.for('__tsHtmlPlugin__'))).toBe(true);
		expect(typeof decorated.getSemanticDiagnostics).toBe('function');
		expect(typeof decorated.getCompletionsAtPosition).toBe('function');
		expect(typeof decorated.getQuickInfoAtPosition).toBe('function');
		expect(typeof decorated.getDefinitionAndBoundSpan).toBe('function');
		expect(typeof decorated.findRenameLocations).toBe('function');
		expect(typeof decorated.getCodeFixesAtPosition).toBe('function');

		expect(decorated.getSemanticDiagnostics(filePath)).toEqual([]);
	});

	it('propagates a native error without retrying the request', () => {
		const { program, filePath } = makeProgram('');
		const info = makeFakeInfo(program);
		const failure = new Error('native signature help failed');
		const native = vi.fn(() => {
			throw failure;
		});
		info.languageService.getSignatureHelpItems = native;
		const service = openService(info);

		expect(() => service.getSignatureHelpItems(filePath, 0, undefined)).toThrow(failure);
		expect(native).toHaveBeenCalledTimes(1);
	});

	it('falls back to the original service on a Lit error but respects cancellation', () => {
		const { program, filePath } = makeProgram('');
		const info = makeFakeInfo(program);
		const native = vi.fn(() => ({ newText: '</native>' }));
		info.languageService.getJsxClosingTagAtPosition = native;
		const cancellation = new ts.OperationCanceledException();
		let failure: unknown = new Error('analysis failed');
		info.languageService.getProgram = () => {
			throw failure;
		};
		const service = openService(info);

		const close = () => service.getJsxClosingTagAtPosition(filePath, 0);
		expect(close()).toEqual({ newText: '</native>' });
		expect(native).toHaveBeenCalledWith(filePath, 0);
		expect(native.mock.contexts[0]).toBe(info.languageService);
		failure = cancellation;
		expect(close).toThrow(cancellation);
		expect(native).toHaveBeenCalledTimes(1);
	});

	it('avoids duplicate diagnostics when the upstream Lit plugin loaded first', () => {
		const { program } = makeProgram('');
		const info = makeFakeInfo(program);
		Object.assign(info.languageService, { [Symbol.for('__tsHtmlPlugin__')]: {} });

		const plugin = pluginModuleFactory({ typescript: ts });
		expect(plugin.create(info)).toBe(info.languageService);
	});

	it('transfers configuration updates on reload and stops listening on disposal', () => {
		const { program } = makeProgram('');
		const info = makeFakeInfo(program);
		const options = vi.spyOn(info.project, 'getCompilerOptions');
		const first = pluginModuleFactory({ typescript: ts });
		const next = pluginModuleFactory({ typescript: ts });
		const service = first.create(info);
		try {
			expect(next.create({ ...info, languageService: service })).toBe(service);
			options.mockClear();
			first.onConfigurationChanged?.({ strict: true });
			expect(options).not.toHaveBeenCalled();
			next.onConfigurationChanged?.({ strict: true });
			expect(options).toHaveBeenCalledOnce();
		} finally {
			service.dispose();
		}
		options.mockClear();
		next.onConfigurationChanged?.({});
		expect(options).not.toHaveBeenCalled();
	});

	it('reports diagnostics for lit-html templates through the decorated service', () => {
		const { program, filePath } = makeProgram(
			[
				'const html = (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values);',
				'const t = html`<unknown-element-x></unknown-element-x>`;',
			].join('\n'),
		);

		const info = makeFakeInfo(program, { rules: { 'no-unknown-tag-name': true } });
		const decorated = openService(info);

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
		const service = openService(info, plugin);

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
	const service = openService(info);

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
it('returns one file change for both Lit declaration edits through the plugin', () => {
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
	const service = openService(info);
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
