import { expect } from 'vitest';

import { getDiagnostics, prepareAnalyzer } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { makeElement } from '../helpers/generate-test-file.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest('Report unknown slot name', () => {
	const { diagnostics } = getDiagnostics(
		[makeElement({ slots: ['foo'] }), "html`<my-element><div slot='bar'></div></my-element>`"],
		{
			rules: { 'no-unknown-slot': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-unknown-slot');
});

tsTest("Don't report known slot name", () => {
	const { diagnostics } = getDiagnostics(
		[makeElement({ slots: ['foo'] }), "html`<my-element><div slot='foo'></div></my-element>`"],
		{
			rules: { 'no-unknown-slot': true },
		},
	);
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report known, unnamed slot name", () => {
	const { diagnostics } = getDiagnostics(
		[makeElement({ slots: [''] }), "html`<my-element><div slot=''></div></my-element>`"],
		{
			rules: { 'no-unknown-slot': true },
		},
	);
	hasNoDiagnostics(diagnostics);
});

tsTest('Fix a missing slot attribute using only names safe to insert into the template', () => {
	const element = makeElement({ slots: ['a"b', 'foo', 'a`b', 'a\\b', '${label}'] });
	const source = 'html`<my-element><div></div></my-element>`';
	const config = { rules: { 'no-unknown-slot': true, 'no-unknown-attribute': true } };
	const { analyzer, sourceFile } = prepareAnalyzer([element, source], config);
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	hasDiagnostic(diagnostics, 'no-unknown-slot');
	expect(diagnostics[0].fixMessage).toBe("Add slot attribute with: 'foo'?");

	const fixes = analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, diagnostics[0].location);
	expect(fixes).toHaveLength(1);
	expect(fixes[0].message).toBe("Add slot attribute for 'foo'.");
	expect(fixes[0].actions).toHaveLength(1);
	const [{ fileName, range, newText }] = fixes[0].actions;
	expect(fileName).toBe(sourceFile.fileName);
	const fixed = source.slice(0, range.start) + newText + source.slice(range.end);
	expect(fixed).toBe('html`<my-element><div slot="foo"></div></my-element>`');
	hasNoDiagnostics(getDiagnostics([element, fixed], config).diagnostics);
});

tsTest('Report a missing slot without offering a fix when no name is safe', () => {
	const { analyzer, sourceFile } = prepareAnalyzer(
		[makeElement({ slots: ['${label}'] }), 'html`<my-element><div></div></my-element>`'],
		{ rules: { 'no-unknown-slot': true } },
	);
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	hasDiagnostic(diagnostics, 'no-unknown-slot');
	expect(diagnostics[0].fixMessage).toBeUndefined();
	const fixes = analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, diagnostics[0].location);
	expect(fixes).toEqual([]);
});
