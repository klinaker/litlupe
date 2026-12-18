import type { CompilerOptions } from 'typescript';

import { expect } from 'vitest';

import type { TestFile } from '../helpers/compile-files.js';

import { prepareAnalyzer } from '../helpers/analyze.js';
import { tsTest } from '../helpers/ts-test.js';

const plain = 'class Widget extends HTMLElement {}\ncustomElements.define("x-widget", Widget);\n';
const template = (binding: string) => 'html`<x-widget ' + binding + '></x-widget>`;';
const config = { rules: { 'no-unknown-property': true, 'no-unknown-attribute': true } };
const declares = /^(Document (property|attribute)|Add reactive property|Add getter and setter) /;

function setup(
	text: string,
	files: TestFile[] = [],
	options: CompilerOptions = {},
	enabled = true,
) {
	const { analyzer, sourceFile } = prepareAnalyzer(
		[{ fileName: '/app.ts', text, entry: true }, ...files],
		enabled ? config : {},
		options,
	);
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	const fixes = (at: string) => {
		const start = text.indexOf(at);
		expect(start).toBeGreaterThanOrEqual(0);
		return analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, { start, end: start });
	};
	return {
		diagnostics,
		fixes,
		actions: (at: string) => fixes(at).filter((f) => declares.test(f.message)),
	};
}

tsTest('keeps typo and data actions first and preserves property casing in same-file fixes', () => {
	const text = plain + template('titel="abc" .numItems=${42}');
	const { fixes, actions } = setup(text);
	expect(fixes('titel').map((f) => f.message)).toEqual([
		"Change attribute to 'data-titel'",
		"Change attribute to 'title'",
		"Document attribute 'titel: string' on Widget",
	]);
	const [accessors, doc] = actions('numItems');
	const start = plain.indexOf('{}') + 1;
	expect(accessors).toEqual({
		message: "Add getter and setter 'numItems: number' to Widget",
		name: '',
		actions: [
			{
				fileName: '/app.ts',
				range: { start, end: start },
				newText: `
  #numItems: number | undefined;

  get numItems() {
    return this.#numItems;
  }

  set numItems(value: number | undefined) {
    this.#numItems = value;
  }
`,
			},
		],
	});
	expect(doc).toEqual({
		message: "Document property 'numItems: number' on Widget",
		name: '',
		actions: [
			{
				fileName: '/app.ts',
				range: { start: 0, end: 0 },
				newText: '/**\n * @prop {Number} numItems\n */\n',
			},
		],
	});
	for (const edit of [accessors.actions[0], doc.actions[0]]) {
		const result = text.slice(0, edit.range.start) + edit.newText + text.slice(edit.range.end);
		expect(setup(result).diagnostics.map((d) => d.source)).toEqual(['no-unknown-attribute']);
	}
});

tsTest(
	'inserts accessors before existing fields with matching line endings and indentation',
	() => {
		const source = plain.replace('{}', '{\r\n\t#field = 1; // keep\r\n\r\n\trender() {}\r\n}');
		const text = source + template('.test=${"hello"}');
		const edit = setup(text).actions('test=')[0].actions[0];
		const start = source.indexOf('\r\n');
		expect(edit.range).toEqual({ start, end: start });
		expect(edit.newText).toContain(
			'\r\n\t#test: string | undefined;\r\n\r\n\tget test() {\r\n\t\treturn this.#test;',
		);
	},
);

tsTest('only documents custom element lifecycle callbacks', () => {
	const callbacks = [
		'connectedCallback',
		'disconnectedCallback',
		'connectedMoveCallback',
		'adoptedCallback',
		'attributeChangedCallback',
		'formAssociatedCallback',
		'formDisabledCallback',
		'formResetCallback',
		'formStateRestoreCallback',
	];
	const { actions } = setup(
		plain + template(callbacks.map((name) => '.' + name + '=${1}').join(' ')),
	);
	for (const name of callbacks) {
		expect(actions(name + '=').map((a) => a.message)).toEqual([
			`Document property '${name}: number' on Widget`,
		]);
	}
});

tsTest('only documents properties a base class can access during construction', () => {
	for (const body of [
		'constructor() { super(); Object.assign(this, {test: 1}); }',
		'initial = Object.assign(this, {test: 1});',
	]) {
		const base = `class Base extends HTMLElement { ${body} }\nclass Middle extends Base {}\n`;
		const { actions } = setup(
			base + plain.replace('HTMLElement', 'Middle') + template('.test=${1}'),
		);
		expect(actions('test=').map((a) => a.message)).toEqual([
			"Document property 'test: number' on Widget",
		]);
	}
});

tsTest('only documents fields already declared by a subclass, including across imports', () => {
	const { actions } = setup('export ' + plain + template('.test=${1} .count=${1} .other=${1}'), [
		{
			fileName: '/child.ts',
			text: `import { Widget as Parent } from "./app.js";
				class Child extends Parent { test = 3; static other = 1; }
				customElements.define('x-child', Child);
				class Grandchild extends Child { count = 4; }
				class Unrelated extends HTMLElement { other = 1; }`,
		},
	]);
	for (const name of ['test', 'count']) {
		expect(actions(name + '=').map((a) => a.message)).toEqual([
			`Document property '${name}: number' on Widget`,
		]);
	}
	expect(actions('other=')[0].message).toContain('Add getter and setter');
});

tsTest('keeps accessors available when a base only uses this in ordinary methods', () => {
	const base = 'class Base extends HTMLElement { log() { console.log(this); } }\n';
	const { actions } = setup(base + plain.replace('HTMLElement', 'Base') + template('.test=${1}'));
	expect(actions('test=')[0].message).toBe("Add getter and setter 'test: number' to Widget");
});

tsTest(
	'widens direct primitive literals and homogeneous unions without converting numeric text',
	() => {
		const { actions } = setup(
			plain +
				'declare const size: "small" | "large";\n' +
				template(
					'count="42" ?is-busy=${false} .itemSize=${size} .enabled=${true} .text=${"yes"} label=${size}',
				),
		);
		for (const [name, type] of Object.entries({
			count: 'string',
			'is-busy': 'boolean',
			itemSize: 'string',
			enabled: 'boolean',
			text: 'string',
			label: 'string',
		})) {
			const attr = ['count', 'is-busy', 'label'].includes(name);
			expect(actions(name).map((a) => a.message)).toEqual([
				...(attr ? [] : [`Add getter and setter '${name}: ${type}' to Widget`]),
				`Document ${attr ? 'attribute' : 'property'} '${name}: ${type}' on Widget`,
			]);
		}
	},
);

tsTest(
	'edits the imported JavaScript declaration, preserving matching type-map and imported name registrations',
	() => {
		const { actions } = setup('import "./register.js";\n' + template('item-id="a"'), [
			{ fileName: '/element.js', text: '// Copyright\nexport class Widget extends HTMLElement {}' },
			{ fileName: '/name.ts', text: 'export const tag="x-widget";' },
			{
				fileName: '/register.ts',
				text: 'import {Widget} from "./element.js"; import {tag} from "./name.js"; customElements.define(tag,Widget); declare global {interface HTMLElementTagNameMap {"x-widget": Widget}}',
			},
		]);
		expect(actions('item-id')[0]?.actions).toEqual([
			{
				fileName: '/element.js',
				range: { start: 13, end: 13 },
				newText: '/**\n * @attr {String} item-id\n */\n',
			},
		]);
	},
);

tsTest('never creates members on conflicting registrations or unresolved constructors', () => {
	for (const extra of ['class Other extends HTMLElement {}', '']) {
		const registration = `${extra} customElements.define("x-widget",${extra ? 'Other' : 'makeElement()'});`;
		for (const separate of [true, false]) {
			const { actions, fixes } = setup(
				plain + (separate ? '' : registration) + template('new-label="yes"'),
				separate ? [{ fileName: '/other.ts', text: registration }] : [],
			);
			expect(actions('new-label')).toEqual([]);
			expect(fixes('new-label')[0].message).toContain('data-new-label');
		}
	}
});

tsTest('does not create accessors over existing private fields or decorated members', () => {
	for (const body of ['#numItems = 0;', '@other() unrelated = 0;']) {
		const text = plain.replace('{}', `{ ${body} }`) + template('.numItems=${1}');
		const { actions, diagnostics } = setup(text);
		expect(diagnostics.map((d) => d.source)).toContain('no-unknown-property');
		expect(actions('numItems=')).toEqual([]);
	}
});

tsTest('does not document collisions even when attributes are unknown', () => {
	const text = `class Base extends HTMLElement { protected inheritedName = 1; }
	/**
	 * @property {String} documentedName
	 * @attribute {String} stored
	 */
	class Widget extends Base {
		private hiddenName = 1; readonly fixed = 1; static singleton = 1;
		get computed() { return 1; } set secret(v:string) {} method() {}
	}
	customElements.define("x-widget", Widget);`;
	const names = [
		'inherited-name',
		'documented-name',
		'hidden-name',
		'fixed',
		'singleton',
		'computed',
		'secret',
		'method',
		'focus',
		'inner-h-t-m-l',
	];
	const { actions } = setup(
		text + template(names.map((n) => n + '="a"').join(' ') + ' .stored=${1}'),
	);
	for (const name of names) {
		expect(actions(name + '=')).toEqual([]);
	}
	expect(actions('stored=')).toEqual([]);
});

tsTest('declines unsafe assignments and inconsistent uses, including another file', () => {
	const bindings = [
		'bare',
		'bad:name="x"',
		'.not-valid=${1}',
		'some-${dynamic}="x"',
		'?flag="false"',
		'.unresolved=${missing}',
		'.directive=${ifDefined("x")}',
		'.uncertain=${unknownValue}',
		'.anything=${anything}',
		'.mixed=${mixed}',
		'.nullable=${nullable}',
		'.obj=${{}}',
		'.items=${[1]}',
		'.callback=${()=>1}',
		'.generic=${value}',
		'.different=${1}',
		'conflict="hello"',
	];
	const text =
		plain +
		`declare const unknownValue:unknown, anything:any, mixed:number|string, nullable:string|null;
	declare function ifDefined(s:string):string;
	function render<T extends string>(value:T){${template(bindings.join(' '))}}` +
		template('?conflict=${true}');
	const { actions } = setup(text, [
		{ fileName: '/other.ts', text: template('.different=${"two"}') },
	]);
	for (const binding of bindings) {
		const name = binding.replace(/^[.?]/, '');
		expect(actions(name), binding).toEqual([]);
	}
});

tsTest(
	'keeps multiline component docs, expands single-line JSDoc and ignores unrelated blocks',
	() => {
		for (const [before, after] of [
			['/** Label. */', '/** Label.\r\n * @attr {String} label\r\n */'],
			['/*\r\n * @slot right\r\n */', '/*\r\n * @slot right\r\n * @attr {String} label\r\n */'],
			['/* license */', '/* license */\r\n/**\r\n * @attr {String} label\r\n */'],
		]) {
			const body = plain.replaceAll('\n', '\r\n') + template('label="x"');
			const text = before + '\r\n' + body;
			const { actions } = setup(text);
			const edit = actions('label=')[0].actions[0];
			const result = text.slice(0, edit.range.start) + edit.newText + text.slice(edit.range.end);
			expect(result).toBe(after + '\r\n' + body);
			expect(setup(result).diagnostics).toEqual([]);
		}
	},
);

tsTest('requires a project-owned class and runtime registration', () => {
	const binding = template('project-only="x"');
	for (const [source, files] of [
		[
			'interface HTMLElementTagNameMap {"x-widget": Widget} class Widget extends HTMLElement {}',
			[],
		],
		['customElements.define("x-widget",class Widget extends HTMLElement {});', []],
		[plain.replace('extends HTMLElement', 'extends mixin(HTMLElement)'), []],
		[plain.replace('extends HTMLElement', 'extends Missing'), []],
		['declare class Widget extends HTMLElement {} customElements.define("x-widget", Widget);', []],
		[
			'customElements.define("x-widget", Widget);',
			[{ fileName: '/external.d.ts', text: 'declare class Widget extends HTMLElement {}' }],
		],
		['', [{ fileName: '/node_modules/pkg/widget.ts', text: plain }]],
		[
			'customElements.define("x-widget", Widget);',
			[{ fileName: '/node_modules/pkg/widget.ts', text: 'class Widget extends HTMLElement {}' }],
		],
	] as const) {
		const { actions } = setup(source + binding, [...files]);
		expect(actions('project-only'), source).toEqual([]);
	}
});

tsTest('leaves disabled rules, suppression, built-ins and missing tags alone', () => {
	const binding = template('new-label="x" .myCount=${1}');
	const disabled = setup(plain + binding, [], {}, false);
	expect(disabled.diagnostics).toEqual([]);
	for (const x of [
		disabled,
		setup(plain + binding.replace('<x-widget', '<!-- @ts-ignore --><x-widget')),
		setup(binding),
		setup(binding.replaceAll('x-widget', 'div')),
	]) {
		expect(x.actions('new-label')).toEqual([]);
		expect(x.actions('myCount')).toEqual([]);
	}
});

const lit = [
	{
		fileName: '/node_modules/lit/index.d.ts',
		text: 'export class LitElement extends HTMLElement {}',
	},
	{
		fileName: '/node_modules/lit/decorators.d.ts',
		text: 'export declare const customElement:any,property:any,state:any;',
	},
	{
		fileName: '/node_modules/lit/decorators/custom-element.d.ts',
		text: 'export declare const customElement:any;',
	},
];
const standard = { experimentalDecorators: false, useDefineForClassFields: true };
const legacy = { experimentalDecorators: true, useDefineForClassFields: false };
const header =
	'import { LitElement } from "lit";\nimport { customElement } from "lit/decorators.js";\n';
const widget = '@customElement("x-widget")\nclass Widget extends LitElement ';
const reactive = header.replace('customElement', 'customElement, property, state');
const attr = template('is-ready=${"yes"}');
const insert = `@property({ type: String, attribute: "is-ready" })`;

tsTest(
	'adds a standalone decorator import and a standard property with matching indentation',
	() => {
		const source = (
			header.replace('/decorators.js', '/decorators/custom-element.js') +
			widget +
			'{\n\t/** Keep */\n\trender() {}\n}\n' +
			attr
		).replaceAll('\n', '\r\n');
		const fixes = setup(source, lit, standard).actions('is-ready');
		expect(fixes).toHaveLength(1);
		const pos = source.indexOf('import { customElement');
		const start = source.indexOf('{\r\n\t') + 1;
		expect(fixes[0].actions).toEqual([
			{
				fileName: '/app.ts',
				range: { start: pos, end: pos },
				newText: 'import { property } from "lit/decorators/property.js";\r\n',
			},
			{
				fileName: '/app.ts',
				range: { start, end: start },
				newText: `\r\n\t${insert}\r\n\taccessor isReady: string | undefined;`,
			},
		]);
	},
);

tsTest('reuses genuine decorator imports and places fields beside existing properties', () => {
	const text =
		reactive +
		widget +
		'{\n\t@property() titleText = ""; // keep\n\t@state() protected inner = 1;\n}\n' +
		attr;
	const pos = text.indexOf('\n\t@state');
	expect(setup(text, lit, legacy).actions('is-ready')[0]?.actions).toEqual([
		{
			fileName: '/app.ts',
			range: { start: pos, end: pos },
			newText: `\n\t${insert}\n\tisReady?: string;`,
		},
	]);
});

tsTest('does not expose reactive state or bypass a disabled or remapped attribute', () => {
	const source =
		reactive +
		widget +
		`{
		@state() protected inner = 1;
		@property({attribute:false}) hiddenName = '';
		@property({attribute:'elsewhere'}) mappedName = '';
		@property({attribute:'private-name'}) private privateField = '';
	}\n`;
	const { actions } = setup(
		source + template('inner="a" hidden-name="a" mapped-name="a" private-name="a" safe-label="a"'),
		lit,
		legacy,
	);
	for (const name of ['inner', 'hidden-name', 'mapped-name', 'private-name']) {
		expect(actions(name + '=')).toEqual([]);
	}
	expect(actions('safe-label')).toHaveLength(1);
});

tsTest('does not generate duplicate static declarations or mix decorator styles', () => {
	for (const [body, settings] of [
		['static properties = {isReady:{attribute:"is-ready"}};', legacy],
		['static get properties(){return {isReady:{type:String}}}', legacy],
		['@property() accessor existing = "";', legacy],
		['@property() existing = "";', standard],
		['', { experimentalDecorators: true, useDefineForClassFields: true }],
		['', { experimentalDecorators: true }],
	] as const) {
		const { actions, fixes } = setup(reactive + widget + '{' + body + '}\n' + attr, lit, settings);
		expect(actions('is-ready='), body).toEqual([]);
		expect(fixes('is-ready=')[0].message).toContain('data-is-ready');
	}
});

tsTest(
	'rejects ambiguous, type-only, fake or shadowed imports and unsupported Lit inheritance',
	() => {
		for (const source of [
			header + 'const property = 1;\n',
			header + 'const String = Number;\n',
			header.replace('customElement', 'customElement, type property'),
			header.replace('customElement', 'customElement, property, property as other'),
			header.replace('import { customElement', 'import type { customElement'),
			'import {LitElement} from "lit"; const customElement=()=>()=>{};\n',
			header.replace(
				'import { LitElement } from "lit";',
				'class LitElement extends HTMLElement {}',
			),
		]) {
			const { actions, fixes } = setup(source + widget + '{}\n' + attr, lit, standard);
			expect(actions('is-ready'), source).toEqual([]);
			expect(fixes('is-ready')[0].message).toContain('data-is-ready');
		}
	},
);
tsTest('keeps a unique aliased property import and discovers the generated attribute', () => {
	const source =
		header.replace('customElement', 'customElement, property as reactive') + widget + '{}\n' + attr;
	const fix = setup(source, lit, standard).actions('is-ready')[0];
	expect(fix?.actions).toHaveLength(1);
	const edit = fix.actions[0];
	expect(edit.newText).toBe(
		'\n  @reactive({ type: String, attribute: "is-ready" })\n  accessor isReady: string | undefined;\n',
	);
	const result = source.slice(0, edit.range.start) + edit.newText + source.slice(edit.range.end);
	expect(setup(result, lit, standard).diagnostics).toEqual([]);
});

tsTest(
	'deduplicates registrations pointing to the same declaration and rejects contradictory maps',
	() => {
		const text = plain + template('other-name="one"');
		expect(
			setup(text, [
				{ fileName: '/register.ts', text: 'customElements.define("x-widget",Widget)' },
			]).actions('other-name'),
		).toHaveLength(1);
		expect(
			setup(
				text +
					'class Other extends HTMLElement {} interface HTMLElementTagNameMap {"x-widget": Other}',
			).actions('other-name'),
		).toEqual([]);
	},
);
tsTest('keeps property-only booleans unobserved and unset', () => {
	const source = reactive + widget + '{}\n' + template('.isReady=${true}');
	const fixes = setup(source, lit, standard).actions('isReady');
	expect(fixes[0].actions).toEqual([
		{
			fileName: '/app.ts',
			range: { start: source.indexOf('{}') + 1, end: source.indexOf('{}') + 1 },
			newText: '\n  @property({ attribute: false })\n  accessor isReady: boolean | undefined;\n',
		},
	]);
});
tsTest('withholds declarations for malformed values and incomplete members', () => {
	for (const source of [
		plain + template('broken==oops'),
		plain + template('broken=oops"'),
		plain + template('broken="a${1}b"'),
		plain + template('broken='),
		plain + template('.broken=${ }'),
	]) {
		expect(setup(source).actions('broken'), source).toEqual([]);
	}
});

tsTest('rejects type-only heritage and local decorator name collisions', () => {
	for (const source of [
		header.replace('import { LitElement', 'import type { LitElement'),
		header.replace('import { LitElement', 'import { type LitElement'),
		reactive + 'const property = 1;\n',
		header.replace('customElement', 'customElement, property as state'),
	]) {
		expect(
			setup(source + widget + '{}\n' + attr, lit, standard).actions('is-ready'),
			source,
		).toEqual([]);
	}
});

tsTest('keeps license comments separate from component documentation', () => {
	const license = '/*\n * @license My package\n */\n';
	const text = license + plain + template('new-label="yes"');
	const { actions } = setup(text);
	const edit = actions('new-label')[0].actions[0];
	const result = text.slice(0, edit.range.start) + edit.newText + text.slice(edit.range.end);
	expect(result).toBe(
		license + '/**\n * @attr {String} new-label\n */\n' + text.slice(license.length),
	);
	expect(setup(result).diagnostics).toEqual([]);
});
tsTest('resolves a uniquely aliased Lit registration before creating the first property', () => {
	const source =
		header.replace('customElement', 'customElement as register') +
		widget.replace('@customElement', '@register') +
		'{}\n' +
		attr;
	const { actions } = setup(source, lit, standard);
	expect(actions('is-ready').map((f) => f.message)).toEqual([
		"Add reactive property 'isReady: string' to Widget",
	]);
});

tsTest('rejects a type-only class import at the registration site', () => {
	const app =
		'import type {Widget} from "./widget.js"; customElements.define("x-widget",Widget);\n' + attr;
	const { actions } = setup(app, [
		{ fileName: '/widget.ts', text: 'export class Widget extends HTMLElement {}' },
	]);
	expect(actions('is-ready')).toEqual([]);
});
tsTest('keeps quick fixes available while a template expression is empty', () => {
	const unfinished = template('other=${}');
	const valid = template('my-label="foo"');
	for (const { fixes } of [
		setup(plain + valid, [{ fileName: '/other.ts', text: unfinished }]),
		setup(plain + unfinished + valid),
	]) {
		expect(fixes('my-label').map((f) => f.message)).toEqual([
			"Change attribute to 'data-my-label'",
			"Document attribute 'my-label: string' on Widget",
		]);
	}
	const { fixes, actions } = setup(plain + template('unfinished=${} complete="yes"'));
	expect(fixes('unfinished').map((f) => f.message)).toEqual([
		"Change attribute to 'data-unfinished'",
	]);
	expect(actions('complete')).toHaveLength(1);
});

tsTest('never shadows a global function when adding a decorator import', () => {
	const { fixes, actions } = setup(
		header + widget + '{ count = property(1); }\n' + attr,
		[
			...lit,
			{ fileName: '/ambient.d.ts', text: 'declare function property(value: number): number;' },
		],
		standard,
	);
	expect(fixes('is-ready')[0].message).toContain('data-is-ready');
	expect(actions('is-ready')).toEqual([]);
});

tsTest('preserves component contracts alongside a license in the same comment', () => {
	const doc = '/** @license MIT\n * @attr {String} old-name\n';
	const body = ' */\n' + plain + template('old-name="str" my-label="val"');
	const text = doc + body;
	const { actions, diagnostics } = setup(text);
	expect(diagnostics).toHaveLength(1);
	const edit = actions('my-label')[0].actions[0];
	const result = text.slice(0, edit.range.start) + edit.newText + text.slice(edit.range.end);
	expect(result).toBe(doc + ' * @attr {String} my-label\n' + body);
	expect(setup(result).diagnostics).toEqual([]);
});

tsTest('attaches new JSDoc to a class after a statement on the same line', () => {
	const body = 'export ' + plain + template('.numItems=${1}');
	const text = 'const before = 1; ' + body;
	const edit = setup(text).actions('numItems').at(-1)!.actions[0];
	const result = text.slice(0, edit.range.start) + edit.newText + text.slice(edit.range.end);
	expect(result).toBe('const before = 1;\n/**\n * @prop {Number} numItems\n */\n' + body);
	expect(setup(result).diagnostics).toEqual([]);
});

tsTest('requires value namespace imports for both heritage and registration', () => {
	for (const keyword of ['type ', '']) {
		const source =
			header.replace('{ LitElement }', keyword + '* as lit') +
			widget.replace('extends LitElement', 'extends lit.LitElement') +
			'{}\n' +
			attr;
		const registration =
			'import ' +
			keyword +
			'* as elements from "./element.js"; customElements.define("x-widget",elements.Widget);\n' +
			attr;
		for (const { actions, fixes } of [
			setup(source, lit, standard),
			setup(registration, [
				{ fileName: '/element.ts', text: 'export class Widget extends HTMLElement {}' },
			]),
		]) {
			expect(fixes('is-ready')[0].message).toContain('data-is-ready');
			expect(actions('is-ready')).toHaveLength(keyword ? 0 : 1);
		}
	}
});

tsTest('keeps globalThis.HTMLElement as a valid qualified base', () => {
	const source = plain.replace('extends HTMLElement', 'extends globalThis.HTMLElement');
	expect(setup(source + attr).actions('is-ready')).toHaveLength(1);
});

tsTest('requires a real DOM registry even when the constructor resolves', () => {
	for (const receiver of ['customElements', 'window.customElements', 'globalThis.customElements']) {
		const source = 'export {};\n' + plain.replace('customElements', receiver) + attr;
		expect(setup(source).actions('is-ready'), receiver).toHaveLength(1);
		const fake = '{define(tag:string, ctor:unknown) {}}';
		const shadow =
			receiver === 'customElements'
				? 'const customElements = ' + fake
				: 'const ' + receiver.split('.')[0] + ' = {customElements:' + fake + '}';
		const { actions, fixes } = setup(shadow + ';\n' + source);
		expect(fixes('is-ready')[0].message).toContain('data-is-ready');
		expect(actions('is-ready'), receiver).toEqual([]);
	}
});

tsTest('preserves symbol constituents when inferring binding declarations', () => {
	const text =
		plain + 'declare const value: string | symbol;\n' + template('.maybeSymbol=${value}');
	expect(setup(text).actions('maybeSymbol')).toEqual([]);
});
