import { getDiagnostics } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest("Don't report unknown attributes when 'no-unknown-attribute' is turned off", () => {
	const { diagnostics } = getDiagnostics("html`<input foo='' />`", {
		rules: { 'no-unknown-attribute': false },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Report unknown attributes on known element', () => {
	const { diagnostics } = getDiagnostics("html`<input foo='' />`", {
		rules: { 'no-unknown-attribute': true },
	});
	hasDiagnostic(diagnostics, 'no-unknown-attribute');
});

tsTest("Don't report unknown attributes", () => {
	const { diagnostics } = getDiagnostics('html`<input required />`', {
		rules: { 'no-unknown-attribute': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report unknown attributes on unknown element", () => {
	const { diagnostics } = getDiagnostics("html`<unknown-element foo=''></unknown-element>`", {
		rules: { 'no-unknown-attribute': true, 'no-unknown-tag-name': false },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report unknown data- attributes", () => {
	const { diagnostics } = getDiagnostics("html`<input data-foo='' />`", {
		rules: { 'no-unknown-attribute': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report element expressions", () => {
	const { diagnostics } = getDiagnostics('html`<input ${x} />`', {
		rules: { 'no-unknown-attribute': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report known attributes from a non-JSDoc block comment", () => {
	const { diagnostics } = getDiagnostics(
		`/*
		 * @attr item-id
		 */
		class MyElement extends HTMLElement {}
		customElements.define("my-element", MyElement);
		html\`<my-element item-id="x"></my-element>\``,
		{ rules: { 'no-unknown-attribute': true, 'no-unknown-tag-name': true } },
	);
	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report attributes from a static observedAttributes property", () => {
	const { diagnostics } = getDiagnostics(
		`
		class MyElement extends HTMLElement {
			static readonly observedAttributes = ["is-loading"] as const;
		}
		customElements.define("my-element", MyElement);
		html\`<my-element is-loading></my-element>\`;
	`,
		{ rules: { 'no-unknown-attribute': true } },
	);

	hasNoDiagnostics(diagnostics);
});

tsTest("Don't report transitive inherited properties", () => {
	const { diagnostics } = getDiagnostics(
		`
		class BaseElement extends HTMLElement {
			disabled = false;
		}
		class IntermediateElement extends BaseElement {
			mapItemId = "";
		}
		class ScalePicker extends IntermediateElement {
			name = "";
		}
		customElements.define("scale-picker", ScalePicker);
		html\`<scale-picker .name="\${"scale"}" .disabled="\${true}" .mapItemId="\${"map"}"></scale-picker>\`;
	`,
		{ rules: { 'no-unknown-attribute': true, 'no-unknown-property': true } },
	);

	hasNoDiagnostics(diagnostics);
});

tsTest("Don't infer public attributes from getAttribute implementation details", () => {
	const { diagnostics } = getDiagnostics(
		`
		class MyElement extends HTMLElement {
			get internalValue() {
				return this.getAttribute("internal-value");
			}
		}
		customElements.define("my-element", MyElement);
		html\`<my-element internal-value="value"></my-element>\`;
	`,
		{ rules: { 'no-unknown-attribute': true } },
	);

	hasDiagnostic(diagnostics, 'no-unknown-attribute');
});
