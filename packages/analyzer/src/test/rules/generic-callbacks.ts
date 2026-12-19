import { expect } from 'vitest';

import { DefaultLitLupeContext } from '../../lib/analyze/default-litlupe-context.js';
import { LitLupe } from '../../lib/analyze/litlupe.js';
import { compileFiles } from '../helpers/compile-files.js';
import { create71Fixture } from '../helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from '../helpers/ts-test.js';

for (const strictFunctionTypes of [true, false]) {
	tsTest(
		`Inferred picker callbacks agree with direct assignments (strictFunctionTypes=${strictFunctionTypes})`,
		() => {
			const cases = [
				['returnsLiteral', 'transform', 'v: string | number', true, '"ok"'],
				['wrongReturn', 'transform', 'v: string', false, 'number'],
				['voidTarget', 'callback', 'v: string', true, 'number'],
				['matching', 'callback', 'v: string', true],
				['genericIdentity', 'transform', 'v: U', true, 'U', '<U>'],
				['genericWrongReturn', 'transform', 'v: U', false, 'number', '<U>'],
				['genericWrongInput', 'callback', 'v: number, x?: U', false, 'void', '<U>'],
				['genericExtraRequired', 'callback', 'v: U, x: U', false, 'void', '<U>'],
				['genericConstraint', 'callback', 'v: U', false, 'void', '<U extends number>'],
				['genericValidConstraint', 'callback', 'v: U', true, 'void', '<U extends string>'],
				['extraOptional', 'callback', 'v: string, index?: number', true],
				['defaulted', 'callback', 'v: string, index = 0', true],
				['trailingVoid', 'callback', 'v: string, unused: void', true],
				['tupleVoid', 'callback', '...args: [string, void, ...number[]]', true],
				['extraRequired', 'callback', 'v: string, index: number', false],
				['wider', 'callback', 'v: string | number', true],
				['narrower', 'callback', 'v: "only"', !strictFunctionTypes],
				['wrongType', 'callback', 'v: number', false],
				['ignoresIndex', 'indexed', 'v: string', true],
				['requiresIndex', 'indexed', 'v: string, index: number', !strictFunctionTypes],
				['extraRest', 'callback', 'v: string, ...indices: number[]', true],
				['restSource', 'pair', '...values: string[]', true],
				['wrongRestSource', 'pair', 'v: string, ...values: number[]', false],
				['aliasRest', 'callback', '...rows: Rows<string>', false],
				['aliasTarget', 'rows', 'row: {value:string}', true],
				['wrongAliasTarget', 'rows', 'v: string', false],
				['arrayAlias', 'batch', 'rows: { value: string }[]', true],
				['wrongArrayAlias', 'batch', 'rows: string[]', false],
				['optionalField', 'batch', 'rows: { value?: string }[]', true],
				['missingField', 'batch', 'rows: { value: string, extra: number }[]', !strictFunctionTypes],
				['readonlyInput', 'readonlyBatch', 'rows: readonly string[]', true],
				['mutableInput', 'readonlyBatch', 'rows: string[]', !strictFunctionTypes],
				['tupleInput', 'tuple', 'pair: [string, number]', true],
				['requiresTuple', 'list', 'pair: [string]', !strictFunctionTypes],
				['tupleAlias', 'pairAlias', 'pair: [string, number]', true],
				['wrongTupleAlias', 'pairAlias', 'pair: string[]', false],
				['wrongTuple', 'tuple', 'pair: [number, string]', false],
				['bothRest', 'group', '...values: string[]', true],
				['wrongBothRest', 'group', '...values: number[]', false],
				['tupleRest', 'callback', '...args: [string, number?]', true],
				['wrongTupleRest', 'callback', '...args: [number, number?]', false],
				['requiredTupleRest', 'callback', '...args: [string, number]', false],
				['tupleRestTail', 'pair', '...args: [string, ...string[]]', true],
				['wrongTupleRestTail', 'pair', '...args: [string, ...number[]]', false],
				['middleRest', 'pair', '...args: [string, ...number[], string]', true],
				['wrongMiddleRest', 'callback', '...args: [number, ...number[], number]', false],
				['shortMiddleRest', 'callback', '...args: [string, ...number[], string]', false],
				['wrongSuffix', 'pair', '...args: [string, ...string[], number]', false],
				['unionRest', 'callback', '...args: [string] | [number, number]', true],
				['wrongUnionRest', 'callback', '...args: [number] | [number, number]', false],
				[
					'shortUnionRest',
					'callback',
					'...args: [string, number] | [string, number, number]',
					false,
				],
				['unionRestTooLong', 'pair', '...args: [string] | [number, number]', false],
				['neverRest', 'callback', 'v: string, ...args: never', !strictFunctionTypes],
				['variadic', 'callback', '...args: [string, ...U]', true, 'void', '<U extends unknown[]>'],
				[
					'wrongVariadic',
					'callback',
					'...args: [number, ...U]',
					false,
					'void',
					'<U extends unknown[]>',
				],
				['tupleRestTarget', 'args', 'value: string, index?: number', true],
				['wrongTupleRestTarget', 'args', 'value: number', false],
				['restTarget', 'group', 'v: string, next: string', true],
				['wrongRestTarget', 'group', 'v: string, next: number', false],
			] as const;
			const checks = cases.map(
				([name, property, parameters, valid, result = 'void', generic = '']) => ({
					name,
					valid,
					declaration:
						name === 'defaulted'
							? `function ${name}(${parameters}) {}`
							: `declare const ${name}: ${generic}(${parameters}) => ${result};`,
					assignment: `picker.${property} = ${name};`,
					binding: `${property}=\${${name}}`,
				}),
			);
			const text = `
export {};
declare function html(parts: TemplateStringsArray, ...values: unknown[]): unknown;
type Pair<U> = [U, number];
type Rows<U> = Array<{value:U}>;
class Picker<T> extends HTMLElement {
	items!: T[];
	rows!: (...rows:Rows<T>)=>void;
	batch!: (rows: Rows<T>) => void;
	readonlyBatch!: (rows: readonly T[]) => void;
	tuple!: (pair: [T,number]) => void;
	list!: (list: T[]) => void;
	pairAlias!: (pair: Pair<T>) => void;
	transform!: (v: T) => T;
	callback!: (v: T) => void;
	args!: (...args: [T, number?]) => void;
	indexed!: (v: T, index?: number) => void;
	pair!: (first: T, second: T) => void;
	group!: (...values: T[]) => void;
}
customElements.define("x-picker", Picker);
declare const items: string[];
declare const picker: Picker<(typeof items)[number]>;
${checks
	.map(
		({ declaration, assignment, binding }) => `
${declaration}
${assignment}
html\`<x-picker .items=\${items} .${binding}></x-picker>\`;`,
	)
	.join('')}`;
			const ts = getCurrentTsModule();
			const fileName = '/fixture.ts';
			// Use a direct assignment in the same native program as the Lit binding.
			const fixture =
				getCurrentCompilerBackend() === 'typescript71'
					? create71Fixture(text, [], { noLib: false, lib: ['esnext', 'dom'], strictFunctionTypes })
					: undefined;
			const compiled = fixture
				? undefined
				: compileFiles({ fileName, text }, { strictFunctionTypes });
			const context = new DefaultLitLupeContext({
				ts,
				compiler: fixture?.compiler,
				getProgram: () => compiled!.program,
			});
			const diagnostics = new LitLupe(context).getDiagnosticsInFile(fileName);
			const native = fixture
				? fixture.snapshot
						.getConfiguredProject('/tsconfig.json')!
						.program.getSemanticDiagnostics(fileName)
						.map(({ code, pos }) => [code, pos])
				: compiled!.program
						.getSemanticDiagnostics(compiled!.sourceFile)
						.map(({ code, start }) => [code, start]);
			expect(native).toEqual(
				checks.filter((c) => !c.valid).map((c) => [2322, text.indexOf(c.assignment)]),
			);

			expect.soft(diagnostics).toHaveLength(native.length);
			for (const { name, assignment, binding } of checks) {
				const rejected = native.some(([, start]) => start === text.indexOf(assignment));
				const errors = diagnostics.filter((d) => d.location.start === text.indexOf(binding));
				expect
					.soft(
						errors.map((d) => d.source),
						name,
					)
					.toEqual(rejected ? ['no-incompatible-type-binding'] : []);
			}
		},
	);
}
