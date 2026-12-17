import { expect } from 'vitest';

import { getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest('Report unclosed tags', () => {
	const { diagnostics } = getDiagnostics('html`<div><div></div>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
	expect(diagnostics[0].message).toBe("This tag isn't closed.");
});

tsTest("Don't blame a child tag when an unfinished template reaches end of input", () => {
	const { diagnostics } = getDiagnostics('html`<template><p>Text</p>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
	expect(diagnostics[0].message).toBe("This tag isn't closed.");
});

tsTest("Don't report void elements", () => {
	const { diagnostics } = getDiagnostics('html`<img>`', { rules: { 'no-unclosed-tag': true } });
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report void elements with self closing syntax", () => {
	const { diagnostics } = getDiagnostics('html`<img />`', { rules: { 'no-unclosed-tag': true } });
	hasNoDiagnostics(diagnostics);
});

for (const [template, tag, trigger] of [
	['<p><div></div></p>', 'p', '<div>'],
	['<p>Unclosed Content<div></div></p>', 'p', '<div>'],
	// Regression for https://github.com/runem/lit-analyzer/issues/283
	['<p> <div></div></p>', 'p', '<div>'],
	['<p data-path=/docs/>Text<div></div>', 'p', '<div>'],
	['<p>Before<ul><li>Item</li></ul>After</p>', 'p', '<ul>'],
	['${intro}<p>${text} <!-- <div> -->\n <ul class="items"></ul>', 'p', '<ul>'],
	['<ul><li>One<li>Two</li></ul>', 'li', '<li>'],
	['<dl><dt>Term<dd>Definition</dd></dl>', 'dt', '<dd>'],
	['<table><tr><td>One<td>Two</td></tr></table>', 'td', '<td>'],
	['<ul><li>Last ${text} <!-- </li> -->\n </ul>', 'li', '</ul>'],
] as const) {
	tsTest(`Explain how ${trigger} implicitly closes <${tag}> in ${template}`, () => {
		const source = 'html`' + template + '`';
		const { diagnostics } = getDiagnostics(source, { rules: { 'no-unclosed-tag': true } });
		hasDiagnostic(diagnostics, 'no-unclosed-tag');
		const start = source.indexOf(`<${tag}`) + 1;
		expect(diagnostics[0].location).toEqual({ start, end: start + tag.length });
		expect(diagnostics[0].message).toBe(
			`${trigger} implicitly closes <${tag}>. Place </${tag}> before ${trigger}.`,
		);
	});
}

tsTest('Explain when </table> closes both the row and its cell', () => {
	const { diagnostics } = getDiagnostics('html`<table><tr><td>One</table>`', {
		rules: { 'no-unclosed-tag': true },
	});
	expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
		'</table> implicitly closes <tr>. Place </tr> before </table>.',
		'</table> implicitly closes <td>. Place </td> before </table>.',
	]);
});

// Self-closing tags do not exist in HTML. They are only valid in SVG and MathML.
tsTest('Report non-void element using self closing syntax', () => {
	const { diagnostics } = getDiagnostics('html`<p /><div></div>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

tsTest("Report self closing 'p' tag containing text content", () => {
	const { diagnostics } = getDiagnostics('html`<p />Unclosed Content<div></div>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

tsTest("Don't report explicit closing 'p' tag containing text content", () => {
	const { diagnostics } = getDiagnostics('html`<p>Unclosed Content</p><div></div>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Recover explicitly closed custom elements in createElement clone templates', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
declare const viewId: string;
createElement(html\`
	<legend-group
		.map=\${map}
		.viewId=\${viewId}
	</legend-group>
\`);
createElement(html\`
	<legend-toggle
		.map=\${map}
		.viewId=\${viewId}
	</legend-toggle>
\`);
`,
	);
	hasNoDiagnostics(diagnostics);
});

// parse5 only misparses the end tag as bogus attributes when the start tag
// carries attributes and has not been closed with '>'. These variants
// therefore exercise the actual recovery path.
tsTest('Recover custom-element end tags with whitespace or uppercase spelling', () => {
	for (const endTag of ['</legend-group >', '</LEGEND-GROUP>']) {
		const { diagnostics } = getDiagnostics(`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
createElement(html\`<legend-group .map=\${map}
	${endTag}\`);
`);
		hasNoDiagnostics(diagnostics);
	}
});

tsTest('Recover custom elements with content following the recovered end tag', () => {
	const { diagnostics } = getDiagnostics(`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
createElement(html\`
	<legend-group .map=\${map}
	</legend-group>
	<div></div>
\`);
`);
	hasNoDiagnostics(diagnostics);
});

tsTest(
	"Don't report unknown attributes for the recovered end tag of a registered custom element",
	() => {
		const { diagnostics } = getDiagnostics(
			`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
class LegendGroup extends HTMLElement {
	map?: unknown;
}
customElements.define("legend-group", LegendGroup);
createElement(html\`
	<legend-group
		.map=\${map}
	</legend-group>
\`);
`,
		);
		hasNoDiagnostics(diagnostics);
	},
);

tsTest('Keep real attributes named like the recovered custom element', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function createElement(value: unknown): unknown;
class MyElement extends HTMLElement {}
customElements.define("my-element", MyElement);
createElement(html\`<my-element my-element="x" </my-element>\`);
`,
		{ rules: { 'no-unknown-attribute': true, 'no-unclosed-tag': true } },
	);
	hasDiagnostic(diagnostics, 'no-unknown-attribute');
});

for (const whitespace of [' ', '\n']) {
	tsTest(`Report malformed end tags with ${JSON.stringify(whitespace)} after the slash`, () => {
		const { diagnostics } = getDiagnostics(
			`createElement(html\`<my-element value="x" </${whitespace}my-element>\`);`,
			{
				rules: { 'no-unclosed-tag': true },
			},
		);
		hasDiagnostic(diagnostics, 'no-unclosed-tag');
	});
}

tsTest('Report end tags with non-HTML whitespace after the name', () => {
	const { diagnostics } = getDiagnostics(
		'createElement(html`<my-element value="x" </my-element\u00a0>`);',
		{
			rules: { 'no-unclosed-tag': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

tsTest('Report custom element in createElement clone template without any end tag', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
createElement(html\`<legend-group .map=\${map}>\`);
`,
		{ rules: { 'no-unclosed-tag': true } },
	);
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

tsTest('Report custom element with a misspelled end tag in createElement clone template', () => {
	const { diagnostics } = getDiagnostics(
		`
declare function createElement(value: unknown): unknown;
declare const map: unknown;
createElement(html\`<legend-group .map=\${map}
	</legend-grop>
\`);
`,
		{ rules: { 'no-unclosed-tag': true } },
	);
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

// Recovery is currently scoped to createElement clone templates only.
// This test pins that decision: plain lit templates still report.
tsTest('Report explicitly closed custom element in a plain lit template', () => {
	const { diagnostics } = getDiagnostics(
		`
declare const map: unknown;
html\`<legend-group .map=\${map}
</legend-group>\`;
`,
		{ rules: { 'no-unclosed-tag': true } },
	);
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
});

tsTest('Report genuinely self-closing custom-element input', () => {
	const { diagnostics } = getDiagnostics('html`<div><legend-group /></div>`', {
		rules: { 'no-unclosed-tag': true },
	});
	hasDiagnostic(diagnostics, 'no-unclosed-tag');
	expect(diagnostics[0].message).toBe(
		"This tag isn't closed. Custom elements cannot be self closing.",
	);
});

for (const [name, wrap] of [
	['qualified helper', (template: string) => 'helpers.createElement(' + template + ')'],
	['aliased helper', (template: string) => 'cloneElement(' + template + ')'],
	['parenthesized argument', (template: string) => 'createElement((' + template + '))'],
] as const) {
	tsTest('Report malformed custom elements in ' + name, () => {
		const template = 'html`<my-element value="x" </my-element>`';
		const { diagnostics } = getDiagnostics(wrap(template), { rules: { 'no-unclosed-tag': true } });
		hasDiagnostic(diagnostics, 'no-unclosed-tag');
	});
}
