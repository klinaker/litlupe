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
			const { native, diagnostics } = compareAssignments(text, [], { strictFunctionTypes });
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

function compareAssignments(
	text: string,
	files: [string, string][] = [],
	options: { strictFunctionTypes?: boolean; verbatimModuleSyntax?: boolean } = {},
) {
	const ts = getCurrentTsModule();
	const fileName = '/fixture.ts';
	// Use a direct assignment in the same native program as the Lit binding.
	const fixture =
		getCurrentCompilerBackend() === 'typescript71'
			? create71Fixture(text, files, {
					noLib: false,
					lib: ['esnext', 'dom'],
					module: 'esnext',
					...options,
				})
			: undefined;
	const compiled = fixture
		? undefined
		: compileFiles(
				[{ fileName, text }, ...files.map(([fileName, text]) => ({ fileName, text }))],
				options,
			);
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
	return { native, diagnostics };
}

const prelude = `
export {};
declare function html(parts: TemplateStringsArray, ...values: unknown[]): unknown;
`;

const listFiles: [string, string][] = [
	[
		'/list.d.ts',
		`
		export class VirtualList<T = unknown> extends HTMLElement {
			items: T[];
			renderItem: (row: T, index: number) => string;
		}
		declare global { interface HTMLElementTagNameMap { 'virtual-list': VirtualList } }
	`,
	],
	[
		'/stub.ts',
		`
		export class Stub extends HTMLElement {
			items: unknown[] = [];
			renderItem!: (row: unknown, index: number) => string;
		}
		customElements.define('virtual-list', Stub);
	`,
	],
];

tsTest('Infers nested rows from the imported tag map despite an unrelated registration', () => {
	for (const useStub of [false, true]) {
		const receiver = useStub ? "import('./stub.js').Stub" : 'List<T[]>';
		const text =
			prelude +
			`
		import './${useStub ? 'stub' : 'list'}.js';
		type List<T> = import('./list.js').VirtualList<T>;
		class View<T> {
			#rows: T[][] = [];
			render() {
				const row = (value: T[], index: number) => String(value[index]);
				const wrong = (value: string[], index: number) => String(value[index]);
				const ok: ${receiver}['renderItem'] = row;
				const bad: ${receiver}['renderItem'] = wrong;
				return html\`
					<virtual-list .items=\${this.#rows} .renderItem=\${row}></virtual-list>
					<virtual-list .items=\${this.#rows} .renderItem=\${wrong}></virtual-list>
				\`;
			}
		}
	`;
		const { native, diagnostics } = compareAssignments(text, listFiles);
		// A type reference alone must not override a registration imported at runtime.
		const rejected = useStub ? ['row', 'wrong'] : ['wrong'];
		expect(native).toEqual(
			(useStub ? ['ok:', 'bad:'] : ['bad:']).map((marker) => [2322, text.indexOf(marker)]),
		);
		expect(diagnostics.map((d) => [d.source, d.location.start])).toEqual(
			rejected.map((name) => [
				'no-incompatible-type-binding',
				text.indexOf('renderItem=${' + name + '}'),
			]),
		);
	}
});

for (const [statement, verbatimModuleSyntax, registered] of [
	["import './stub.js';", false, true],
	["export { Stub } from './stub.js';", false, true],
	["export * from './stub.js';", false, true],
	["import type { Stub } from './stub.js'; export type Rows = Stub['items'];", true, false],
	["import { type Stub } from './stub.js'; export type Rows = Stub['items'];", false, false],
	["import { type Stub } from './stub.js'; export type Rows = Stub['items'];", true, true],
	["export type { Stub } from './stub.js';", true, false],
	["export { type Stub } from './stub.js';", false, false],
	["export { type Stub } from './stub.js';", true, true],
] as const) {
	tsTest(
		`Respects runtime registrations for ${statement} (verbatimModuleSyntax=${verbatimModuleSyntax})`,
		() => {
			const receiver = registered
				? "import('./stub.js').Stub"
				: "import('./list.js').VirtualList<string>";
			const text =
				prelude +
				`
			import './list.js';
			${statement}
			declare const rows: string[];
			const row = (value: string) => value;
			const check: ${receiver}['renderItem'] = row;
			html\`<virtual-list .items=\${rows} .renderItem=\${row}></virtual-list>\`;
		`;
			const { native, diagnostics } = compareAssignments(text, listFiles, { verbatimModuleSyntax });
			expect(native).toEqual(registered ? [[2322, text.indexOf('check:')]] : []);
			expect(diagnostics.map((d) => [d.source, d.location.start])).toEqual(
				registered ? [['no-incompatible-type-binding', text.indexOf('renderItem=')]] : [],
			);
		},
	);
}

for (const [form, registration] of [
	[
		'declaration',
		"class TestDataGrid extends DataGrid<Person> {} customElements.define('test-data-grid', TestDataGrid);",
	],
	['inline class', "customElements.define('test-data-grid', class extends DataGrid<Person> {});"],
	[
		'variable',
		"const TestDataGrid = class extends DataGrid<Person> {}; customElements.define('test-data-grid', TestDataGrid);",
	],
] as const) {
	tsTest(`Specializes inherited instance properties on a concrete receiver (${form})`, () => {
		const text =
			prelude +
			`
			type Person = {name: string};
			class DataGrid<TData> extends HTMLElement {
				menu?: (data: TData[]) => string;
				name?: 'first' | 'last';
				length!: number | null;
			}
			${registration}
			type Grid = ${form === 'inline class' ? 'DataGrid<Person>' : 'InstanceType<typeof TestDataGrid>'};
			const people = (rows: Person[]) => rows[0].name;
			const wrong = (rows: string[]) => rows[0];
			const ok: Grid['menu'] = people;
			const bad: Grid['menu'] = wrong;
			const empty: Grid['name'] = undefined;
			const invalid: Grid['name'] = 'bad';
			const length: Grid['length'] = null;
			html\`
				<test-data-grid .menu=\${people} .name=\${undefined} .length=\${null}></test-data-grid>
				<test-data-grid .menu=\${wrong} .name=\${'bad'}></test-data-grid>
			\`;
		`;
		const { native, diagnostics } = compareAssignments(text);
		expect(native).toEqual([
			[2322, text.indexOf('bad:')],
			[2322, text.indexOf('invalid:')],
		]);
		expect(diagnostics.map((d) => [d.source, d.location.start])).toEqual([
			['no-incompatible-type-binding', text.indexOf('menu=${wrong}')],
			['no-incompatible-type-binding', text.indexOf("name=${'bad'}")],
		]);
		expect(diagnostics[0].message).toContain('Person[]');
	});
}
