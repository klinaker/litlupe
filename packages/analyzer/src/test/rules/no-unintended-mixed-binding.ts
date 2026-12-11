import { getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest('Report mixed binding with expression and "', () => {
	const { diagnostics } = getDiagnostics('html`<input value=${"foo"}" />`');
	hasDiagnostic(diagnostics, 'no-unintended-mixed-binding');
});

tsTest("Report mixed binding with expression and '", () => {
	const { diagnostics } = getDiagnostics("html`<input value=${'foo'}' />`");
	hasDiagnostic(diagnostics, 'no-unintended-mixed-binding');
});

tsTest('Report mixed binding with expression and }', () => {
	const { diagnostics } = getDiagnostics("html`<input value=${'foo'}} />`");
	hasDiagnostic(diagnostics, 'no-unintended-mixed-binding');
});

tsTest('Report mixed binding with expression and /', () => {
	const { diagnostics } = getDiagnostics("html`<input value=${'foo'}/>`");
	hasDiagnostic(diagnostics, 'no-unintended-mixed-binding');
});

tsTest("Don't report mixed binding with expression and %", () => {
	const { diagnostics } = getDiagnostics('html`<input value=${42}% />`');
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report mixed event listener binding directly followed by /", () => {
	const { diagnostics } = getDiagnostics('html`<input @input=${console.log}/>`');
	hasNoDiagnostics(diagnostics);
});

tsTest('Report mixed binding with expression and } inside quotes', () => {
	const { diagnostics } = getDiagnostics('html`<input value="${"foo"}}" />`');
	hasDiagnostic(diagnostics, 'no-unintended-mixed-binding');
});
