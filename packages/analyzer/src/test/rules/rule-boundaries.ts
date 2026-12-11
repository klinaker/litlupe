import { expect } from 'vitest';

import { getDiagnostics } from '../helpers/analyze.js';
import { tsTest } from '../helpers/ts-test.js';

for (const [rule, text] of [
	[
		'no-invalid-tag-name',
		'class ExampleElement extends HTMLElement {} customElements.define("invalid", ExampleElement);',
	],
	[
		'no-invalid-attribute-name',
		'class ExampleElement extends HTMLElement { @property({ attribute: "bad name" }) value!: string; } customElements.define("x-element", ExampleElement);',
	],
	['no-expressionless-property-binding', 'html`<input .value>`;'],
] as const) {
	tsTest(`Compiler rule boundary: ${rule}`, () => {
		const { diagnostics } = getDiagnostics(text, {
			rules: { [rule]: 'error', 'no-incompatible-property-type': 'off' },
		});
		expect(diagnostics.map((diagnostic) => diagnostic.source)).toEqual([rule]);
	});
}
