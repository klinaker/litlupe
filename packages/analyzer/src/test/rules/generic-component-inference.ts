import { expect } from 'vitest';

import { getDiagnostics } from '../helpers/analyze.js';
import { tsTest } from '../helpers/ts-test.js';

const cases = [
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
