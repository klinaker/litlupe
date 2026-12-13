import { DefaultLitLupeContext, LitLupe, makeConfig } from '@litlupe/analyzer';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const file = resolve('templates.ts');
const text = [
	'const styles = css`:host { color: red; }`;',
	'const view = html`<div><span   >Hello</span></div>`;',
	'const incomplete = html`<section>`;',
].join('\n');
writeFileSync(file, text, { flag: 'wx' });
const program = ts.createProgram([file], { noEmit: true });
const context = new DefaultLitLupeContext({ getProgram: () => program, ts });
context.updateConfig(makeConfig({ strict: true }));
const analyzer = new LitLupe(context);

test('CSS diagnostics in native Node ESM', () => {
	const diagnostics = analyzer.getDiagnosticsInFile(file);
	assert.deepEqual(
		diagnostics.filter((item) => item.source === 'no-invalid-css'),
		[],
	);
});

test('CSS hover and completion in native Node ESM', () => {
	const position = text.indexOf('color') + 2;
	assert.ok(analyzer.getQuickInfoAtPosition(file, position)?.secondaryInfo);
	assert.ok(
		analyzer.getCompletionsAtPosition(file, position).some((item) => item.name === 'color'),
	);
});

test('HTML closing tag and formatting in native Node ESM', () => {
	const position = text.indexOf('<section>') + '<section>'.length;
	assert.equal(analyzer.getClosingTagAtPosition(file, position)?.newText, '</section>');
	const edits = analyzer.getFormatEditsInFile(file, { tabSize: 2, convertTabsToSpaces: true });
	assert.ok(edits.some((edit) => edit.newText === '<div><span>Hello</span></div>'));
});
