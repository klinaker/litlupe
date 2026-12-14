import { getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest('Non-boolean-binding with an empty string value is valid', () => {
	const { diagnostics } = getDiagnostics('html`<input required="" />`', {
		rules: { 'no-boolean-in-attribute-binding': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Non-boolean-binding with a boolean type expression is not valid', () => {
	const { diagnostics } = getDiagnostics('html`<input maxlength="${true}" />`', {
		rules: { 'no-boolean-in-attribute-binding': true },
	});
	hasDiagnostic(diagnostics, 'no-boolean-in-attribute-binding');
});

tsTest(
	'Non-boolean-binding on a boolean type attribute with a non-boolean type expression is not valid',
	() => {
		const { diagnostics } = getDiagnostics('html`<input required="${{} as string}" />`', {
			rules: { 'no-boolean-in-attribute-binding': true },
		});
		hasDiagnostic(diagnostics, 'no-boolean-in-attribute-binding');
	},
);

tsTest(
	"Boolean assigned to 'true|'false' doesn't emit 'no-boolean-in-attribute-binding' warning",
	() => {
		const { diagnostics } = getDiagnostics(
			'let b: boolean = true; html`<input aria-expanded="${b}" />`',
			{
				rules: { 'no-boolean-in-attribute-binding': true },
			},
		);
		hasNoDiagnostics(diagnostics);
	},
);

tsTest('Hidden supports presence, explicit keywords and conditional removal', () => {
	const { diagnostics } = getDiagnostics(
		`
declare const nothing: unique symbol;
declare const expanded: boolean, disabled: boolean;
html\`<div hidden></div>
	<div ?hidden=\${disabled}></div>
	<div hidden="hidden"></div>
	<div hidden="until-found"></div>
	<slot hidden=\${expanded ? nothing : disabled || "until-found"}></slot>\`;`,
		{ rules: { 'no-boolean-in-attribute-binding': true, 'no-incompatible-type-binding': true } },
	);
	hasNoDiagnostics(diagnostics);
});

tsTest('Disabled still requires a boolean binding', () => {
	const { diagnostics } = getDiagnostics('html`<button disabled=${"disabled"}></button>`', {
		rules: { 'no-boolean-in-attribute-binding': true },
	});
	hasDiagnostic(diagnostics, 'no-boolean-in-attribute-binding');
});
