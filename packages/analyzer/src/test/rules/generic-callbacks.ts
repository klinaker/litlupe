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
				['identityAsNumber', 'toNumber', 'v: U', false, 'U', '<U>'],
				['genericNumber', 'toNumber', 'v: U', true, 'number', '<U>'],
				['boundedIdentity', 'transform', 'v: U', true, 'U', '<U extends string | number>'],
				['narrowIdentity', 'narrow', 'v: U', !strictFunctionTypes, 'U', '<U extends "only">'],
				['repeatedInput', 'pair', 'v: U, other: U', true, 'U', '<U>'],
				['widenedInput', 'mixedPair', 'v: U, other: U', true, 'U', '<U>'],
				['wrongWidenedResult', 'mixedNarrow', 'v: U, other: U', false, 'U', '<U>'],
				['wrongRepeatedInput', 'indexed', 'v: U, index?: U', false, 'U', '<U>'],
				['selectedFirst', 'choose', 'selected: U, options: U[]', true, 'U', '<U>'],
				['optionsFirst', 'chooseFrom', 'options: U[], selected: U', true, 'U', '<U>'],
				['numericChoices', 'chooseNumber', 'selected: U, options: U[]', false, 'void', '<U>'],
				[
					'numericChoicesFirst',
					'chooseNumberFirst',
					'options: U[], selected: U',
					false,
					'void',
					'<U>',
				],
				['boxedChoice', 'chooseBox', 'selected: U, option: {value: U}', true, 'U', '<U>'],
				['boxedChoiceFirst', 'chooseBoxFirst', 'option: {value: U}, selected: U', true, 'U', '<U>'],
				['nullChoice', 'chooseNull', 'selected: U, options: U[]', true, 'U', '<U>'],
				['literalChoice', 'chooseLiterals', 'selected: U, options: U[]', true, 'U', '<U>'],
				['wrongChoice', 'chooseStrict', 'selected: U, options: U[]', false, 'U', '<U>'],
				['wrongChoiceFirst', 'chooseFromStrict', 'options: U[], selected: U', false, 'U', '<U>'],
				['arrayElement', 'first', 'values: U[]', true, 'U', '<U>'],
				['arrayResult', 'first', 'values: U[]', false, 'U[]', '<U>'],
				['unboundResult', 'transform', 'value?: U', false, 'U[]', '<U>'],
				['unboundTuple', 'wrap', 'value?: U', false, '[U, string]', '<U>'],
				['wrappedIdentity', 'wrap', 'v: U', true, '[U]', '<U>'],
				['wrongWrappedIdentity', 'wrap', 'v: U', false, '[U, U]', '<U>'],
				['nestedInput', 'subscribe', 'listener: (value: U) => void', true, 'void', '<U>'],
				['nestedWrongShape', 'callback', 'listener: (value: U) => void', false, 'void', '<U>'],
				['boundNestedInput', 'listen', 'v: U, listener: (value: U) => void', true, 'void', '<U>'],
				[
					'wrongBoundInput',
					'listenNumber',
					'v: U, listener: (value: U) => void',
					false,
					'void',
					'<U>',
				],
				['mappedResult', 'mapped', 'v: string', true, '{value: number}'],
				['wrongMappedResult', 'mapped', 'v: string', false, '{value: string}'],
				['genericWrongReturn', 'transform', 'v: U', false, 'number', '<U>'],
				['genericWrongInput', 'callback', 'v: number, x?: U', false, 'void', '<U>'],
				['genericExtraRequired', 'callback', 'v: U, x: U', false, 'void', '<U>'],
				['genericConstraint', 'callback', 'v: U', false, 'void', '<U extends number>'],
				['genericValidConstraint', 'callback', 'v: U', true, 'void', '<U extends string>'],
				['restConstraint', 'callback', '...args: U', true, 'void', '<U extends string[]>'],
				['wrongRestConstraint', 'callback', '...args: U', false, 'void', '<U extends number[]>'],
				['wrongRestTuple', 'callback', '...args: U', false, 'void', '<U extends [number]>'],
				['restTuplePrefix', 'callback', '...args: U', true, 'void', '<U extends [string, number]>'],
				['wrongRestTupleTail', 'pair', '...args: U', false, 'void', '<U extends [string, number]>'],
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
				['optionalTail', 'single', 'pair: [string, number?]', true],
				['requiredTail', 'single', 'pair: [string, number]', false],
				['wrongFirst', 'single', 'pair: [number, number?]', false],
				['optionalSource', 'tuple', 'pair: [string, number?]', true],
				['shortResult', 'toTuple', '', true, '[string]'],
				['fullResult', 'toTuple', '', true, '[string, number]'],
				['wrongTail', 'toTuple', '', false, '[string, string]'],
				['missingFirst', 'toTuple', '', false, '[]'],
				['longResult', 'toTuple', '', false, '[string, number, number]'],
				['optionalResult', 'requiredTuple', '', false, '[string, number?]'],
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
	single!: (pair: [T]) => void;
	toTuple!: () => [T, number?];
	requiredTuple!: () => [T, number | undefined];
	wrap!: (v: T) => [T, number?];
	subscribe!: (listener: (value: T) => void) => void;
	listen!: (v: T, listener: (value: T) => void) => void;
	listenNumber!: (v: T, listener: (value: number) => void) => void;
	choose!: (selected: T, options: (T | null)[]) => T | null;
	chooseFrom!: (options: (T | null)[], selected: T) => T | null;
	chooseNumber!: (selected: T, options: number[]) => void;
	chooseNumberFirst!: (options: number[], selected: T) => void;
	chooseBox!: (selected: T, option: {value: T | null}) => T | null;
	chooseBoxFirst!: (option: {value: T | null}, selected: T) => T | null;
	chooseNull!: (selected: T, options: null[]) => T | null;
	chooseLiterals!: (selected: 'one', options: 'two'[]) => T;
	chooseStrict!: (selected: T, options: (T | null)[]) => T;
	chooseFromStrict!: (options: (T | null)[], selected: T) => T;
	first!: (values: T[]) => T;
	mapped!: (v: T) => Readonly<{value: number}>;
	list!: (list: T[]) => void;
	pairAlias!: (pair: Pair<T>) => void;
	transform!: (v: T) => T;
	toNumber!: (v: T) => number;
	narrow!: (v: T) => "only";
	callback!: (v: T) => void;
	args!: (...args: [T, number?]) => void;
	indexed!: (v: T, index?: number) => void;
	pair!: (first: T, second: T) => void;
	mixedPair!: (first: "only", second: T) => T;
	mixedNarrow!: (first: "only", second: T) => "only";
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
