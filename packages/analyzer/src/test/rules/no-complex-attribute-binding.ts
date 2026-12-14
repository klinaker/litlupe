import { expect } from 'vitest';

import { getCodeFixesAtRange, getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { makeElement } from '../helpers/generate-test-file.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest('Complex types are not assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics('html`<input placeholder="${{foo: "bar"}}" />`');
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('Complex types are assignable using a property binding', () => {
	const { diagnostics } = getDiagnostics('html`<input .onclick="${() => {}}" />`');
	hasNoDiagnostics(diagnostics);
});

tsTest('Primitives are not assignable to complex type using an attribute binding', () => {
	const { diagnostics } = getDiagnostics([
		makeElement({ properties: ['complex = {foo: string}'] }),
		'html`<my-element complex="bar"></my-element>`',
	]);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('Complex types are assignable using property binding', () => {
	const { diagnostics } = getDiagnostics([
		makeElement({ properties: ['complex = {foo: string}'] }),
		'html`<my-element .complex="${{foo: "bar"}}"></my-element>`',
	]);
	hasNoDiagnostics(diagnostics);
});

tsTest(
	"Don't check for the assignability of complex types in attribute bindings if the type is a custom lit directive",
	() => {
		const { diagnostics } = getDiagnostics(
			'type Part = {}; type ifExists = (val: any) => (part: Part) => void; html`<input maxlength="${ifExists(123)}" />`',
		);
		hasNoDiagnostics(diagnostics);
	},
);

tsTest('Ignore element expressions', () => {
	const { diagnostics } = getDiagnostics('html`<input ${{x: 1}} />`', {
		rules: { 'no-incompatible-type-binding': false },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Complex types are assignable to attributes using converters', () => {
	const { diagnostics } = getDiagnostics(
		[
			makeElement({
				properties: [
					`@property({ converter: {
						fromAttribute(str) { return str.split(','); },
						toAttribute(arr) { return arr.join(','); }
					}})
					complex: string[];`,
				],
				fullPropertyDeclaration: true,
			}),
			'html`<my-element complex="foo,bar"></my-element>`',
		],
		{
			rules: {
				'no-incompatible-type-binding': 'off',
			},
		},
	);
	hasNoDiagnostics(diagnostics);
});

const opaqueType = `
type Opaque<K, T> = T & {
	readonly __OPAQUE_TYPE_IDENTIFIER__: K;
};
`;

const convertedElement = `
declare function property(options?: unknown): any;
class ConvertedElement extends HTMLElement {
	@property({ converter: {} }) value!: { nested: string };
}
customElements.define("converted-element", ConvertedElement);
`;

tsTest('Opaque string types are assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`${opaqueType}
declare const value: Opaque<"Id", string>;
html\`<input value="\${value}" />\``);
	hasNoDiagnostics(diagnostics);
});

tsTest('Opaque string types are assignable inside a constrained generic', () => {
	const { diagnostics } = getDiagnostics(`${opaqueType}
function render<T extends string>(value: Opaque<"Id", T>) {
	html\`<input value="\${value}" />\`;
}`);
	hasNoDiagnostics(diagnostics);
});

tsTest('Indexed access with a numeric constraint is assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`
type NumberSettings<T> = { [K in keyof T]: number };
function render<T extends NumberSettings<T>>(settings: T, key: keyof T) {
	html\`<input value=\${settings[key]} />\`;
}`);
	hasNoDiagnostics(diagnostics);
});

tsTest('Object-constrained generic types are not assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(
		`function render<T extends object>(value: T) {
	html\`<input value="\${value}" />\`;
}`,
		{ rules: { 'no-incompatible-type-binding': false } },
	);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('A union of opaque string types is assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`${opaqueType}
type EntityId = Opaque<"RecordId", string> | Opaque<"EntityId", string>;
declare const value: EntityId;
html\`<input data-entity-id=\${value} />\``);
	hasNoDiagnostics(diagnostics);
});

tsTest('Opaque numeric types are assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`${opaqueType}
declare const value: Opaque<"Count", number>;
html\`<input data-count="\${value}" />\``);
	hasNoDiagnostics(diagnostics);
});

tsTest('Opaque primitive types are assignable to an attribute target', () => {
	const { diagnostics } = getDiagnostics(
		`${opaqueType}
class MyElement extends HTMLElement {
	@property() opaque!: Opaque<"Id", string>;
}
customElements.define("my-element", MyElement);
html\`<my-element opaque="value"></my-element>\``,
		{ rules: { 'no-incompatible-property-type': false, 'no-incompatible-type-binding': false } },
	);
	hasNoDiagnostics(diagnostics);
});

tsTest('An object intersection is still not assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`
type Complex = { foo: string } & { bar: string };
const value: Complex = { foo: "", bar: "" };
html\`<input data-value="\${value}" />\``);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('A union containing an object is still not assignable using an attribute binding', () => {
	const { diagnostics } = getDiagnostics(`${opaqueType}
type Value = Opaque<"Id", string> | { foo: string };
declare const value: Value;
html\`<input data-value="\${value}" />\``);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('Custom converters allow primitive values for non-primitive attribute targets', () => {
	const { diagnostics } = getDiagnostics(`${convertedElement}
declare const value: string;
html\`<converted-element value="encoded"></converted-element>\`;
html\`<converted-element value="\${value}"></converted-element>\`;`);
	hasNoDiagnostics(diagnostics);
});

tsTest('Non-converted non-primitive attribute targets remain rejected', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function property(options?: unknown): any;
class NonConvertedElement extends HTMLElement {
	@property() value!: { nested: string };
}
customElements.define("non-converted-element", NonConvertedElement);
html\`<non-converted-element value="encoded"></non-converted-element>\`;
`,
		{
			rules: {
				'no-incompatible-property-type': false,
				'no-incompatible-type-binding': false,
			},
		},
	);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('Custom converters do not allow complex values as attribute sources', () => {
	const { diagnostics } = getDiagnostics(
		`${convertedElement}
declare const value: { nested: string };
html\`<converted-element value="\${value}"></converted-element>\`;`,
		{
			rules: { 'no-incompatible-type-binding': false },
		},
	);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest('Custom converters do not suppress nullable attribute diagnostics', () => {
	const { diagnostics } = getDiagnostics(
		`${convertedElement}
declare const value: { nested: string } | undefined;
html\`<converted-element value="\${value}"></converted-element>\`;`,
		{ rules: { 'no-nullable-attribute-binding': true } },
	);
	hasDiagnostic(diagnostics, 'no-nullable-attribute-binding');
});

tsTest('Custom converters do not suppress boolean binding diagnostics', () => {
	const { diagnostics } = getDiagnostics(`${convertedElement}
html\`<converted-element ?value="\${true}"></converted-element>\`;`);
	hasDiagnostic(diagnostics, 'no-incompatible-type-binding');
});

tsTest('Custom converters do not suppress property binding diagnostics', () => {
	const { diagnostics } = getDiagnostics(
		`${convertedElement}
html\`<converted-element .value="\${"encoded"}"></converted-element>\`;`,
		{
			rules: { 'no-incompatible-property-type': false },
		},
	);
	hasDiagnostic(diagnostics, 'no-incompatible-type-binding');
});

tsTest('Custom converters do not suppress security-system diagnostics', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function property(options?: unknown): any;
class StyledElement extends HTMLElement {
	@property({ converter: {} }) style!: { nested: string };
}
customElements.define("styled-element", StyledElement);
declare const value: { nested: string };
html\`<styled-element style="\${value}"></styled-element>\`;
`,
		{ securitySystem: 'ClosureSafeTypes' },
	);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
});

tsTest(
	'Custom converters still run security-system validation for primitive attribute values',
	() => {
		const { diagnostics } = getDiagnostics(
			`
declare function property(options?: unknown): any;
class StyledElement extends HTMLElement {
	@property({ converter: {} }) style!: { nested: string };
}
customElements.define("styled-element", StyledElement);
declare const value: number;
html\`<styled-element style=\${value}></styled-element>\`;
`,
			{
				securitySystem: 'ClosureSafeTypes',
				rules: {
					'no-incompatible-property-type': false,
					'no-incompatible-type-binding': false,
				},
			},
		);
		hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
		expect(diagnostics[0].message).toContain('Closure Safe Type enforcement');
	},
);

const pagePicker = `
class PagePicker extends HTMLElement {
	static get observedAttributes() { return ["options", "items"]; }
	get options(): number[] { return []; }
	items!: number[];
}
customElements.define("page-picker", PagePicker);
`;

tsTest('Observed attribute accepts serialized text independently of a getter-only property', () => {
	const { diagnostics } = getDiagnostics(
		`${pagePicker}
declare const sizes: string;
html\`<page-picker options=\${sizes}></page-picker>\`;`,
		{ rules: { 'no-unknown-attribute': true, 'no-incompatible-type-binding': true } },
	);
	hasNoDiagnostics(diagnostics);
});

tsTest('Observed attribute does not make its getter writable', () => {
	const { diagnostics } = getDiagnostics(
		`${pagePicker}
html\`<page-picker .options=\${[1, 2]}></page-picker>\`;`,
		{ rules: { 'no-unknown-property': true } },
	);
	hasDiagnostic(diagnostics, 'no-unknown-property');
});

tsTest('Observed attributes retain checks for complex values and writable targets', () => {
	const source = `${pagePicker}
html\`<page-picker options=\${[1, 2]} items="1,2"></page-picker>\`;`;
	const { diagnostics } = getDiagnostics(source);
	expect(diagnostics.map(({ source }) => source)).toEqual([
		'no-complex-attribute-binding',
		'no-complex-attribute-binding',
	]);
	expect(diagnostics[0].fixMessage).toBeUndefined();
	expect(diagnostics[1].fixMessage).toBeDefined();
	expect(getCodeFixesAtRange(source, diagnostics[0].location).codeFixes).toEqual([]);
	expect(getCodeFixesAtRange(source, diagnostics[1].location).codeFixes).toHaveLength(1);
});

tsTest('An observed attribute uses the projected primitive union of an inherited accessor', () => {
	const { diagnostics } = getDiagnostics(`
class Base<T> extends HTMLElement {
	static get observedAttributes() { return ["value"]; }
	get value(): T { throw Error(); }
	set value(value: T | undefined) {}
}
class TextPicker extends Base<string> {}
class ListPicker extends Base<number[]> {}
customElements.define("text-picker", TextPicker);
customElements.define("list-picker", ListPicker);
html\`<text-picker value="yes"></text-picker>
	<list-picker value="1,2"></list-picker>\`;
`);
	hasDiagnostic(diagnostics, 'no-complex-attribute-binding');
	expect(diagnostics[0].message).toContain('number[] | undefined');
});
