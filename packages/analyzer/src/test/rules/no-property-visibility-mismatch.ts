import { expect } from 'vitest';

import type { TestFile } from '../helpers/compile-files.js';

import { getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { makeElement } from '../helpers/generate-test-file.js';
import { tsTest } from '../helpers/ts-test.js';

function makeTestElement({
	properties,
}: {
	properties?: Array<{ visibility: string; name: string; internal: boolean }>;
}): TestFile {
	return {
		fileName: 'my-element.ts',
		text: `
		class MyElement extends HTMElement {
			${(properties || []).map(({ name, visibility, internal }) => `@${internal ? 'state' : 'property'}() ${visibility} ${name}: any;`).join('\n')}
		};
		customElements.define("my-element", MyElement);
		`,
	};
}

tsTest('Report public @state properties', () => {
	const { diagnostics } = getDiagnostics(
		makeTestElement({
			properties: [{ name: 'foo', visibility: 'public', internal: true }],
		}),
		{
			rules: { 'no-property-visibility-mismatch': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-property-visibility-mismatch');
});

tsTest('Report private @property properties', () => {
	const { diagnostics } = getDiagnostics(
		makeTestElement({
			properties: [{ name: 'foo', visibility: 'private', internal: false }],
		}),
		{
			rules: { 'no-property-visibility-mismatch': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-property-visibility-mismatch');
});

tsTest("Don't report regular public properties", () => {
	const { diagnostics } = getDiagnostics(
		makeTestElement({
			properties: [{ name: 'foo', visibility: 'public', internal: false }],
		}),
		{
			rules: { 'no-property-visibility-mismatch': true },
		},
	);
	hasNoDiagnostics(diagnostics);
});

for (const visibility of ['private', 'protected'] as const) {
	tsTest(`Don't report ${visibility} @property({ state: true }) properties`, () => {
		const { diagnostics } = getDiagnostics(
			[
				makeElement({
					properties: [`@property({ state: true }) ${visibility} foo: string;`],
					fullPropertyDeclaration: true,
				}),
			],
			{
				rules: { 'no-property-visibility-mismatch': true },
			},
		);
		hasNoDiagnostics(diagnostics);
	});
}

tsTest("Don't report @state properties with '#' prefix", () => {
	const { diagnostics } = getDiagnostics(
		makeTestElement({
			properties: [{ name: '#foo', visibility: '', internal: true }],
		}),
		{
			rules: {
				'no-property-visibility-mismatch': true,
			},
		},
	);
	hasNoDiagnostics(diagnostics);
});

tsTest("Report @property properties with '#' prefix", () => {
	const { diagnostics } = getDiagnostics(
		makeTestElement({
			properties: [{ name: '#foo', visibility: '', internal: false }],
		}),
		{
			rules: {
				'no-property-visibility-mismatch': true,
			},
		},
	);
	hasDiagnostic(diagnostics, 'no-property-visibility-mismatch');
});

tsTest('Report public @internalProperty properties with accurate decorator label', () => {
	const { diagnostics } = getDiagnostics(
		[
			makeElement({
				properties: [`@internalProperty() public foo: string;`],
				fullPropertyDeclaration: true,
			}),
		],
		{
			rules: { 'no-property-visibility-mismatch': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-property-visibility-mismatch');
	expect(diagnostics[0].message).toContain('@internalProperty');
});

tsTest('Report public @property({ state: true }) properties with accurate decorator label', () => {
	const { diagnostics } = getDiagnostics(
		[
			makeElement({
				properties: [`@property({ state: true }) public foo: string;`],
				fullPropertyDeclaration: true,
			}),
		],
		{
			rules: { 'no-property-visibility-mismatch': true },
		},
	);
	hasDiagnostic(diagnostics, 'no-property-visibility-mismatch');
	expect(diagnostics[0].message).toContain('@property({state: true})');
});
