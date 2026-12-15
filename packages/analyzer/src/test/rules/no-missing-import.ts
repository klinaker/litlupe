import { ModuleKind, ModuleResolutionKind } from 'typescript';
import { expect } from 'vitest';

import type { TestFile } from '../helpers/compile-files.js';

import { getDiagnostics, getCodeFixesAtRange } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { makeElement } from '../helpers/generate-test-file.js';
import { tsTest } from '../helpers/ts-test.js';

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
