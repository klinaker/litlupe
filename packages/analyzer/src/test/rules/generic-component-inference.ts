import { expect } from 'vitest';

import { getDiagnostics } from '../helpers/analyze.js';
import { tsTest } from '../helpers/ts-test.js';

const cases = [
	[
		'alias pattern infers from row members',
		'<T>',
		'items!: Rows<T>; selected!: T;',
		'type Rows<U> = Array<{value: U}>; declare const items: {value:string}[];',
		'.items=${items} .selected=${"ok"}',
		0,
	],
	[
		'alias source infers the full element',
		'<T>',
		'items!: T[]; selected!: T;',
		'type Rows<U> = Array<{value: U}>; declare const items: Rows<string>; declare const selected:{value:string};',
		'.items=${items} .selected=${selected}',
		0,
	],
	[
		'sibling items selects string',
		'<T>',
		'items!: T[]; selected!: T;',
		'declare const items: string[]; declare const selected: string;',
		'.items=${items} .selected=${selected}',
		0,
	],
	[
		'sibling items rejects number',
		'<T>',
		'items!: T[]; selected!: T;',
		'declare const items: string[]; declare const selected: number;',
		'.items=${items} .selected=${selected}',
		1,
	],
	['default parameter', '<T = number>', '@property() selected!: T;', '', 'selected="wrong"', 1],
	[
		'constrained candidate',
		'<T extends string>',
		'items!: T[];',
		'declare const items: number[];',
		'.items=${items}',
		1,
	],
	[
		'callback parameter',
		'<T>',
		'items!: T[]; callback!: (item: T) => void;',
		'declare const items: string[]; declare const callback: (item: string) => void;',
		'.items=${items} .callback=${callback}',
		0,
	],
	[
		'callback parameter rejects narrower',
		'<T>',
		'items!: T[]; callback!: (item: T) => void;',
		'declare const items: string[]; declare const callback: (item: "only") => void;',
		'.items=${items} .callback=${callback}',
		1,
	],
	[
		'branded candidate',
		'<T>',
		'items!: T[]; selected!: T;',
		'type Id = string & { readonly brand: unique symbol }; declare const items: Id[]; declare const selected: string;',
		'.items=${items} .selected=${selected}',
		1,
	],
	[
		'recursive member',
		'<T>',
		'items!: T[]; selected!: Link<T>;',
		'interface Link<T> { value: T; next?: Link<T> } declare const items: string[]; declare const selected: Link<string>;',
		'.items=${items} .selected=${selected}',
		0,
	],
	[
		'recursive member rejects incompatible leaf',
		'<T>',
		'items!: T[]; selected!: Link<T>;',
		'interface Link<T> { value: T; next?: Link<T> } declare const items: string[]; declare const selected: Link<number>;',
		'.items=${items} .selected=${selected}',
		1,
	],
	[
		'mapped application is unsupported',
		'<T>',
		'items!: T[]; selected!: { [K in keyof T]: T[K] };',
		'declare const items: { value: string }[]; declare const selected: number;',
		'.items=${items} .selected=${selected}',
		0,
	],
	[
		'conditional application is unsupported',
		'<T>',
		'items!: T[]; selected!: T extends string ? number : boolean;',
		'declare const items: string[]; declare const selected: object;',
		'.items=${items} .selected=${selected}',
		0,
	],
	[
		'indexed application is unsupported',
		'<T extends { value: unknown }>',
		'items!: T[]; selected!: T["value"];',
		'declare const items: { value: string }[]; declare const selected: number;',
		'.items=${items} .selected=${selected}',
		0,
	],
] as const;
for (const [name, parameters, members, declarations, bindings, count] of cases) {
	tsTest(`R8 ${name}`, () => {
		const { diagnostics } = getDiagnostics(
			`${declarations}
class GenericElement${parameters} extends HTMLElement { ${members} }
customElements.define("x-generic", GenericElement);
html\`<x-generic ${bindings}></x-generic>\`;
`,
			{
				rules: { 'no-incompatible-property-type': 'off', 'no-incompatible-type-binding': 'error' },
			},
		);
		expect(diagnostics.map((diagnostic) => diagnostic.source)).toEqual(
			Array.from({ length: count }, () => 'no-incompatible-type-binding'),
		);
	});
}
for (const invalid of [false, true]) {
	tsTest(`R8 inherited generic member ${invalid ? 'rejects number' : 'accepts string'}`, () => {
		const { diagnostics } = getDiagnostics(
			`
class Base<U> extends HTMLElement { items!: U[]; selected!: { value: U }; }
class Derived<T> extends Base<T[]> {}
customElements.define("x-derived", Derived);
declare const items: string[][];
declare const selected: { value: ${invalid ? 'number' : 'string'}[] };
html\`<x-derived .items=\${items} .selected=\${selected}></x-derived>\`;
`,
			{ rules: { 'no-incompatible-type-binding': 'error' } },
		);
		expect(diagnostics.map((diagnostic) => diagnostic.source)).toEqual(
			invalid ? ['no-incompatible-type-binding'] : [],
		);
	});
}

tsTest('Inherited setter retains the concrete write type through an intermediate class', () => {
	const { diagnostics } = getDiagnostics(`
class Base<T> extends HTMLElement {
	set selected(value: T) {}
}
class Middle<U> extends Base<U> {}
class Picker extends Middle<"two"> {}
customElements.define("x-picker", Picker);
html\`<x-picker .selected=\${"two"}></x-picker>
	<x-picker .selected=\${"other"}></x-picker>
	<x-picker .selected=\${undefined}></x-picker>\`;
`);
	expect(diagnostics.map(({ message }) => message)).toEqual([
		`Type '"other"' is not assignable to '"two"'`,
		`Type 'undefined' is not assignable to '"two"'`,
	]);
});

const inheritedAccessor = `
class Base<T> extends HTMLElement {
	get value(): T { throw Error(); }
	set value(value: T | undefined) {}
}
`;

tsTest('Inherited setter specializes an optional array from the derived type parameter', () => {
	const { diagnostics } = getDiagnostics(`${inheritedAccessor}
class Picker<T extends string> extends Base<T[]> {}
customElements.define("x-picker", Picker);
declare const valid: string[];
declare const invalid: number[];
html\`<x-picker .value=\${valid}></x-picker>
	<x-picker .value=\${undefined}></x-picker>
	<x-picker .value=\${invalid}></x-picker>\`;
`);
	expect(diagnostics.map(({ message }) => message)).toEqual([
		"Type 'number[]' is not assignable to 'string[] | undefined'",
	]);
});

tsTest('A sibling binding constrains a generic inherited setter', () => {
	const { diagnostics } = getDiagnostics(`
class Base<U> extends HTMLElement {
	set selected(value: U | undefined) {}
}
class Picker<T> extends Base<T> { items!: T[]; }
customElements.define("x-picker", Picker);
declare const items: string[];
html\`<x-picker .items=\${items} .selected=\${"ok"}></x-picker>
	<x-picker .items=\${items} .selected=\${123}></x-picker>\`;
`);
	expect(diagnostics.map(({ message }) => message)).toEqual([
		"Type '123' is not assignable to 'string | undefined'",
	]);
});

tsTest(
	'TypeScript specializes conditional and array types on inherited setter-only members',
	() => {
		const source = `
class Base<T> extends HTMLElement {
	set items(value: T[]) {}
	set kind(value: T extends string ? string : number) {}
}
class Picker extends Base<string> {}
customElements.define("x-picker", Picker);
declare const frozen: readonly string[];
html\`<x-picker .items=\${["ok"]} .kind=\${"ok"}></x-picker>
	<x-picker .items=\${frozen} .kind=\${123}></x-picker>\`;
`;
		const { diagnostics } = getDiagnostics(source);
		expect(diagnostics.map(({ location }) => location.start)).toEqual([
			source.lastIndexOf('items='),
			source.lastIndexOf('kind='),
		]);
		expect(diagnostics[0].message).toContain("is not assignable to 'string[]'");
		expect(diagnostics[1].message).toContain("is not assignable to 'string'");
	},
);

tsTest('A projected mutable array rejects readonly arrays and tuples', () => {
	const source = `${inheritedAccessor}
class Mutable<T> extends Base<T[]> {}
class ReadOnly<T> extends Base<readonly T[]> {}
class Tuple<T> extends Base<[T]> {}
customElements.define("x-mutable", Mutable);
customElements.define("x-readonly", ReadOnly);
customElements.define("x-tuple", Tuple);
declare const array: readonly string[];
declare const tuple: readonly ["hi"];
html\`<x-mutable .value=\${array}></x-mutable>
	<x-mutable .value=\${tuple}></x-mutable>
	<x-readonly .value=\${array}></x-readonly>
	<x-readonly .value=\${tuple}></x-readonly>
	<x-readonly .value=\${["hi"]}></x-readonly>
	<x-tuple .value=\${tuple}></x-tuple>\`;
`;
	const { diagnostics } = getDiagnostics(source);
	expect(diagnostics.map(({ location }) => location.start)).toEqual([
		source.indexOf('value=${array}'),
		source.indexOf('value=${tuple}'),
		source.lastIndexOf('value=${tuple}'),
	]);
	expect(diagnostics[2].message).toContain('readonly ["hi"]');
});

tsTest(
	'A projected setter displays literal and union array elements without rewriting them',
	() => {
		const { diagnostics } = getDiagnostics(`${inheritedAccessor}
class Literal<T extends "T"> extends Base<T[]> {}
class Sizes<T extends "small" | "large"> extends Base<T[]> {}
customElements.define("x-literal", Literal);
customElements.define("x-sizes", Sizes);
declare const invalid: number[];
html\`<x-literal .value=\${invalid}></x-literal>
	<x-sizes .value=\${invalid}></x-sizes>\`;
`);
		expect(diagnostics.map(({ message }) => message)).toEqual([
			`Type 'number[]' is not assignable to '"T"[] | undefined'`,
			expect.stringMatching(/to '\((?:"small" \| "large"|"large" \| "small")\)\[\] \| undefined'$/),
		]);
	},
);
