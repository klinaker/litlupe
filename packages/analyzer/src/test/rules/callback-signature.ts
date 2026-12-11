import { expect } from 'vitest';

import { prepareAnalyzer, getDiagnostics } from '../helpers/analyze.js';
import { getCurrentTsModule, tsTest } from '../helpers/ts-test.js';

function source(callback: string, expression: string): string {
	return `type Callback = ${callback};
 class CallbackElement extends HTMLElement { callback?: Callback; }
 customElements.define("x-callback", CallbackElement);
 html\`<x-callback .callback=\${${expression}}></x-callback>\`;`;
}

for (const [name, callback, expression, valid] of [
	['matching', '(value: string) => number', '(value: string) => value.length', true],
	['invalid return', '(value: string) => number', '(value: string) => value', false],
	['invalid parameter', '(value: string) => number', '(value: number) => value', false],
	['void return', '(value: string) => void', '(value: string) => value', true],
	['contextual parameter', '(value: string) => number', 'value => value.length', true],
	['generic callback', '<T>(value: T) => T', '<T>(value: T) => value', true],
	[
		'rest parameter',
		'(...values: string[]) => number',
		'(...values: string[]) => values.length',
		true,
	],
	[
		'required extra parameter',
		'(value: string) => number',
		'(value: string, extra: string) => extra.length',
		false,
	],
	[
		'callable properties',
		'{ (value: string): number; required: number }',
		'(value: string) => value.length',
		false,
	],
	['type predicate', '(value: unknown) => value is string', '(value: unknown) => true', false],
	['async callback', '(value: string) => number', 'async (value: string) => value.length', false],
	[
		'optional parameter',
		'(value?: string) => number',
		'(value?: string) => value?.length ?? 0',
		true,
	],
] as const) {
	tsTest(`Property callbacks retain assignability: ${name}`, () => {
		const { diagnostics } = getDiagnostics(source(callback, expression));
		expect(diagnostics.some((d) => d.source === 'no-incompatible-type-binding')).toBe(!valid);
	});
}

tsTest(
	'Matching explicit arrow callbacks use signature queries without checking the arrow body',
	() => {
		const ts = getCurrentTsModule();
		const { analyzer, program, sourceFile } = prepareAnalyzer(
			source('(value: string) => number', '(value: string) => value.length'),
		);
		const checker = program.getTypeChecker();
		const getType = checker.getTypeAtLocation.bind(checker);
		let arrowQueries = 0;
		checker.getTypeAtLocation = (node) => {
			if (node != null && ts.isArrowFunction(node)) {
				arrowQueries++;
			}
			return getType(node);
		};
		expect(analyzer.getDiagnosticsInFile(sourceFile.fileName)).toEqual([]);
		expect(arrowQueries).toBe(0);
	},
);

for (const expression of [
	'(event: Event) => event.type',
	'function(event: Event) { return event.type; }',
]) {
	tsTest(`Inline event callbacks avoid body type checking: ${expression}`, () => {
		const ts = getCurrentTsModule();
		const { analyzer, program, sourceFile } = prepareAnalyzer(
			'html`<button @click=${' + expression + '}></button>`;',
		);
		const checker = program.getTypeChecker();
		const getType = checker.getTypeAtLocation.bind(checker);
		let queries = 0;
		checker.getTypeAtLocation = (node) => {
			if (node != null && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
				queries++;
			}
			return getType(node);
		};
		expect(analyzer.getDiagnosticsInFile(sourceFile.fileName)).toEqual([]);
		expect(queries).toBe(0);
	});
}
