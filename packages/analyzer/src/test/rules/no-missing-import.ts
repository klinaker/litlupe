import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModuleKind, ModuleResolutionKind } from 'typescript';
import { expect, onTestFinished } from 'vitest';

import type { TestFile } from '../helpers/compile-files.js';

import { DefaultLitLupeContext } from '../../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../../lib/analyze/litlupe-config.js';
import { LitLupe } from '../../lib/analyze/litlupe.js';
import { compileCliFiles, resolveCliInputs } from '../../lib/analyze/typescript6-compiler.js';
import { TypeScript71Project } from '../../lib/analyze/typescript71-project.js';
import { getDiagnostics, getCodeFixesAtRange } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { makeElement } from '../helpers/generate-test-file.js';
import { getCurrentCompilerBackend, tsTest } from '../helpers/ts-test.js';

tsTest('Report missing imports of custom elements', () => {
	const { diagnostics } = getDiagnostics([makeElement({}), 'html`<my-element></my-element>`'], {
		rules: { 'no-missing-import': true },
	});
	hasDiagnostic(diagnostics, 'no-missing-import');
});

tsTest('Report missing imports of custom elements with a type-only import', () => {
	const { diagnostics } = getDiagnostics(
		[makeElement({}), "import type {} from './my-element'; html`<my-element></my-element>`"],
		{
			rules: { 'no-missing-import': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-missing-import');
});

tsTest("Don't report missing imports when the custom element has been imported 1", () => {
	const { diagnostics } = getDiagnostics(
		[makeElement({}), "import './my-element'; html`<my-element></my-element>`"],
		{
			rules: { 'no-missing-import': true },
		},
	);
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report missing imports when the custom element has been imported 2", () => {
	const { diagnostics } = getDiagnostics(
		[
			makeElement({}),
			{
				fileName: 'file2.ts',
				text: "import './my-element'",
			},
			"import './file2'; html`<my-element></my-element>`",
		],
		{ rules: { 'no-missing-import': true } },
	);
	hasNoDiagnostics(diagnostics);
});

tsTest(
	"Don't report missing imports when the custom element is included in the globalTags config",
	() => {
		const { diagnostics } = getDiagnostics([makeElement({}), 'html`<my-element></my-element>`'], {
			rules: { 'no-missing-import': true },
			globalTags: ['my-element'],
		});
		hasNoDiagnostics(diagnostics);
	},
);

tsTest('Suggest adding correct import statement', () => {
	const fileContentWithMissingImport = 'html`<my-element></my-element>`';
	const elementTagWithoutImport = 'my-element';

	// the range has to point to the name of an element. In this case it is 6 to 15.
	// html`<my-element></my-element>`
	// 0123456789012345678901234567891
	//       |--------|
	//       my-element
	const start = fileContentWithMissingImport.indexOf(elementTagWithoutImport);
	const end = start + elementTagWithoutImport.length - 1;

	const { codeFixes } = getCodeFixesAtRange(
		[makeElement({}), fileContentWithMissingImport],
		{ start, end },
		{ rules: { 'no-missing-import': true } },
	);
	const correctCodeFixCreated = codeFixes.some((litCodeFix) =>
		litCodeFix.actions.some(
			(litCodeFixAction) => litCodeFixAction.newText === 'import "./my-element";\n',
		),
	);

	expect(correctCodeFixCreated).toBe(true);
});

tsTest('Suggest adding correct import statement for element in nested folder', () => {
	const fileContentWithMissingImport = 'html`<my-element></my-element>`';
	const elementTagWithoutImport = 'my-element';

	// the range has to point to the name of an element. In this case it is 6 to 15.
	// html`<my-element></my-element>`
	// 0123456789012345678901234567891
	//       |--------|
	//       my-element
	const start = fileContentWithMissingImport.indexOf(elementTagWithoutImport);
	const end = start + elementTagWithoutImport.length - 1;
	const nestedElement: TestFile = {
		fileName: '1/2/3/4/5/my-element.ts',
		text: `
		class MyElement extends HTMLElement {
		};
		customElements.define("my-element", MyElement);
		`,
	};
	const { codeFixes } = getCodeFixesAtRange(
		[nestedElement, fileContentWithMissingImport],
		{ start, end },
		{ rules: { 'no-missing-import': true } },
	);

	const correctCodeFixCreated = codeFixes.some((litCodeFix) =>
		litCodeFix.actions.some(
			(litCodeFixAction) => litCodeFixAction.newText === 'import "./1/2/3/4/5/my-element";\n',
		),
	);

	expect(correctCodeFixCreated).toBe(true);
});

tsTest('Suggest adding explicit .js extension under NodeNext moduleResolution', () => {
	const fileContentWithMissingImport = 'html`<my-element></my-element>`';
	const start = fileContentWithMissingImport.indexOf('my-element');
	const end = start + 'my-element'.length - 1;

	const { codeFixes } = getCodeFixesAtRange(
		[makeElement({}), fileContentWithMissingImport],
		{ start, end },
		{ rules: { 'no-missing-import': true } },
		{ module: ModuleKind.NodeNext, moduleResolution: ModuleResolutionKind.NodeNext },
	);

	expect(
		codeFixes.some((fix) =>
			fix.actions.some((action) => action.newText === 'import "./my-element.js";\n'),
		),
	).toBe(true);
});

tsTest('Suggest adding explicit /index.js and .mjs extensions under Node16/NodeNext', () => {
	const fileContentWithMissingImport = 'html`<my-element></my-element>`';
	const start = fileContentWithMissingImport.indexOf('my-element');
	const end = start + 'my-element'.length - 1;

	const indexElement: TestFile = {
		fileName: 'components/index.ts',
		text: `class MyElement extends HTMLElement {} customElements.define("my-element", MyElement);`,
	};
	const { codeFixes: indexFixes } = getCodeFixesAtRange(
		[indexElement, fileContentWithMissingImport],
		{ start, end },
		{ rules: { 'no-missing-import': true } },
		{ module: ModuleKind.Node16, moduleResolution: ModuleResolutionKind.Node16 },
	);
	expect(
		indexFixes.some((fix) =>
			fix.actions.some((action) => action.newText === 'import "./components/index.js";\n'),
		),
	).toBe(true);

	const mtsElement: TestFile = {
		fileName: 'my-element.mts',
		text: `class MyElement extends HTMLElement {} customElements.define("my-element", MyElement);`,
	};
	const { codeFixes: mtsFixes } = getCodeFixesAtRange(
		[mtsElement, fileContentWithMissingImport],
		{ start, end },
		{ rules: { 'no-missing-import': true } },
		{ module: ModuleKind.NodeNext },
	);
	expect(
		mtsFixes.some((fix) =>
			fix.actions.some((action) => action.newText === 'import "./my-element.mjs";\n'),
		),
	).toBe(true);

	const pkgElement: TestFile = {
		fileName: 'node_modules/my-pkg/index.d.ts',
		text: `declare class PkgElement extends HTMLElement {} declare global { interface HTMLElementTagNameMap { "pkg-element": PkgElement; } }`,
	};
	const pkgUsage = 'html`<pkg-element></pkg-element>`';
	const pkgStart = pkgUsage.indexOf('pkg-element');
	const pkgEnd = pkgStart + 'pkg-element'.length - 1;
	const { codeFixes: pkgFixes } = getCodeFixesAtRange(
		[pkgElement, pkgUsage],
		{ start: pkgStart, end: pkgEnd },
		{ rules: { 'no-missing-import': true } },
		{ module: ModuleKind.NodeNext, moduleResolution: ModuleResolutionKind.NodeNext },
	);
	expect(
		pkgFixes.some((fix) => fix.actions.some((action) => action.newText === 'import "my-pkg";\n')),
	).toBe(true);
});

for (const [name, header, newline] of [
	['plain source', '', '\n'],
	['shebang', '#!/usr/bin/env node\n', '\n'],
	['directives', '"use client";\n\'use strict\'\n', '\n'],
	['shebang and directives', '#!/usr/bin/env node\r\n"use strict"; // keep\r\n', '\r\n'],
	['existing import', 'import "./other"; // keep\n', '\n'],
	['triple-slash reference', '/// <reference path="./types.d.ts" />\n', '\n'],
]) {
	tsTest('inserts a separate import after the header in ' + name, () => {
		const body = '// @ts-ignore' + newline + 'const demo = html`<my-element></my-element>`;';
		const text = header + body;
		const start = text.indexOf('my-element');
		const { codeFixes } = getCodeFixesAtRange(
			[makeElement({}), text],
			{ start, end: start + 9 },
			{ rules: { 'no-missing-import': true } },
		);
		const fixes = codeFixes.filter((fix) => fix.message.startsWith('Import <my-element>'));
		expect(fixes).toHaveLength(1);
		expect(fixes[0].actions).toHaveLength(1);
		const { range, newText } = fixes[0].actions[0];
		expect(text.slice(0, range.start) + newText + text.slice(range.end)).toBe(
			header + 'import "./my-element";' + newline + body,
		);
	});
}

tsTest('resolves package imports mapped to emitted files in the virtual project', () => {
	const text = 'html`<x-badge></x-badge>`';
	const { codeFixes } = getCodeFixesAtRange(
		[
			{ fileName: '/package.json', text: '{"imports":{"#ui/*":"./dist/*.js"}}' },
			{
				fileName: '/src/badge.ts',
				text: 'customElements.define("x-badge", class extends HTMLElement {});',
			},
			{ fileName: '/src/view.ts', text, entry: true },
		],
		{ start: 6, end: 13 },
		{ rules: { 'no-missing-import': true } },
		{ moduleResolution: ModuleResolutionKind.Bundler, rootDir: '/src', outDir: '/dist' },
	);
	expect(codeFixes[0]?.actions[0].newText).toBe('import "#ui/badge";\n');
});

tsTest('keeps the emitted extension for NodeNext package subpaths without exports', () => {
	const { codeFixes } = getCodeFixesAtRange(
		[
			{
				fileName: '/node_modules/pkg/src/badge.mts',
				text: 'customElements.define("x-badge", class extends HTMLElement {});',
			},
			{ fileName: '/view.mts', text: 'html`<x-badge></x-badge>`', entry: true },
		],
		{ start: 6, end: 13 },
		{ rules: { 'no-missing-import': true } },
		{ module: ModuleKind.NodeNext, moduleResolution: ModuleResolutionKind.NodeNext },
	);
	expect(codeFixes[0]?.actions[0].newText).toBe('import "pkg/src/badge.mjs";\n');
});

tsTest('applies verified workspace exports, package imports, paths and relative fallbacks', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'lit-import-')));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const write = (name: string, text: string) => {
		const file = join(root, name);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	};
	const config = join(root, 'tsconfig.json');
	const entry = join(root, 'apps/demo/src/view.ts');
	const cases = [
		['x-badge', 'packages/elements/src/badge/register.ts', '@example/elements/badge'],
		['x-local', 'apps/demo/src/internal/local.ts', '#ui/local'],
		['x-card', 'packages/elements/src/card/register.ts', '@example/elements/components/card'],
		['x-grid', 'packages/elements/src/grid/grid.ts', '@example/elements/widgets/grid'],
		['x-native', 'packages/elements/src/button.native.ts', '@example/elements/button'],
		['x-icon', 'apps/demo/src/ui/icon.ts', 'ui/icon'],
		['x-other', 'apps/demo/src/ui/other.ts', './ui/other'],
		['x-hidden', 'node_modules/hidden/private.ts', undefined],
	] as const;
	const files = [entry, ...cases.map(([, file]) => join(root, file))];
	for (const [tag, name] of cases) {
		write(name, `customElements.define("${tag}", class extends HTMLElement {});`);
	}
	const compilerOptions = {
		module: 'esnext',
		moduleResolution: 'bundler',
		preserveSymlinks: true,
		moduleSuffixes: ['.native', ''],
		paths: {
			'ui/*': ['./apps/demo/shadow/*', './apps/demo/src/ui/*'],
			'lib/*': ['./packages/elements/src/*'],
		},
	};
	write('tsconfig.json', JSON.stringify({ compilerOptions, files }));
	write(
		'packages/elements/package.json',
		JSON.stringify({
			name: '@example/elements',
			exports: {
				'./badge': './src/badge/register.ts',
				'./components/*': { import: './src/*/register.js', require: './src/other.js' },
				'./widgets/*': './src/*/*.ts',
				'./button': './src/button.js',
			},
		}),
	);
	mkdirSync(join(root, 'node_modules/@example'));
	symlinkSync(join(root, 'packages/elements'), join(root, 'node_modules/@example/elements'));
	write('apps/demo/package.json', '{"imports":{"#ui/*":"./src/internal/*.ts"}}');
	write('apps/demo/shadow/other.ts', 'export {};');
	write('node_modules/hidden/package.json', '{"name":"hidden","exports":{}}');

	function analyze(text: string, expected: readonly (typeof cases)[number][]) {
		writeFileSync(entry, text);
		const project =
			getCurrentCompilerBackend() === 'typescript71' ? new TypeScript71Project(config) : undefined;
		try {
			const compiler =
				project?.compiler ?? compileCliFiles(resolveCliInputs(files, config)).compiler;
			const context = new DefaultLitLupeContext({ compiler });
			context.updateConfig(makeConfig({ rules: { 'no-missing-import': true } }));
			const analyzer = new LitLupe(context);
			const missing = analyzer
				.getDiagnosticsInFile(entry)
				.filter((d) => d.source === 'no-missing-import');
			expect(missing.map((d) => d.message)).toEqual(
				expected.map(([tag]) => `Missing import for <${tag}>`),
			);
			for (const [i, [, , specifier]] of expected.entries()) {
				const fixes = analyzer.getCodeFixesAtPositionRange(entry, missing[i].location);
				if (!specifier) {
					expect(fixes).toEqual([]);
					continue;
				}
				const [{ range, newText }] = fixes[0].actions;
				expect(newText).toBe(`import "${specifier}";\n`);
				text = text.slice(0, range.start) + newText + text.slice(range.end);
			}
			return text;
		} finally {
			project?.dispose();
		}
	}

	const text = 'html`' + cases.map(([tag]) => `<${tag}></${tag}>`).join('') + '`';
	const edited = analyze(text, cases);
	analyze(
		edited,
		cases.filter(([, , specifier]) => !specifier),
	);
});
