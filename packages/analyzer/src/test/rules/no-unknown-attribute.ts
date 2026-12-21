import { expect } from 'vitest';

import { getDiagnostics, prepareAnalyzer } from '../helpers/analyze.js';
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

tsTest('Correct the modifier and misspelled attribute in a single edit', () => {
	const source = 'html`<input disabld=${false}><input ?disabld=${true}>`';
	const { analyzer, sourceFile } = prepareAnalyzer(source, { strict: true });
	for (const name of ['disabld', '?disabld']) {
		const start = source.indexOf(name);
		const end = start + name.length;
		const fixes = analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, {
			start: start + 1,
			end,
		});
		const fix = fixes.find((entry) => entry.message === "Change attribute to '?disabled'");
		expect(fix?.actions).toEqual([
			{ fileName: sourceFile.fileName, range: { start, end }, newText: '?disabled' },
		]);
	}
});

tsTest("Don't report unknown attributes", () => {
	const { diagnostics } = getDiagnostics('html`<input required />`', {
		rules: { 'no-unknown-attribute': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Accept static and bound ARIA text and offer each attribute once in completions', () => {
	const { analyzer, sourceFile } = prepareAnalyzer(
		`declare const text: string, expanded: boolean;
		html\`
			<button ></button>
			<button aria-description="Saves a copy" aria-braillelabel="Save"
				aria-brailleroledescription="Button">Save</button>
			<button aria-description=\${text} aria-braillelabel=\${text}
				aria-brailleroledescription=\${text} aria-expanded=\${expanded}></button>
			<table><tr>
				<td aria-colindextext="A" aria-rowindextext="First"></td>
				<td aria-colindextext=\${text} aria-rowindextext=\${text}></td>
			</tr></table>
		\`;`,
		{ strict: true },
	);
	hasNoDiagnostics(analyzer.getDiagnosticsInFile(sourceFile.fileName));

	const completions = analyzer.getCompletionsAtPosition(
		sourceFile.fileName,
		sourceFile.text.indexOf('>'),
	);
	for (const name of [
		'aria-description',
		'aria-braillelabel',
		'aria-brailleroledescription',
		'aria-colindextext',
		'aria-rowindextext',
	]) {
		const matches = completions?.filter((entry) => entry.name === name);
		expect(matches, name).toHaveLength(1);
	}
});

tsTest('Report misspelled ARIA attributes and invalid enumerated values', () => {
	const { diagnostics } = getDiagnostics(
		'html`<button aria-expaned="true" aria-expanded="oops"></button>`',
		{ strict: true },
	);
	expect(diagnostics.map((diagnostic) => diagnostic.source)).toEqual([
		'no-unknown-attribute',
		'no-incompatible-type-binding',
	]);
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

tsTest('Missing binding names do not interrupt diagnostics or event completion', () => {
	const source =
		'const handler = () => {}; html`<button =${handler} badattr></button><button @=${handler}></button>`';
	const { analyzer, sourceFile } = prepareAnalyzer(source, { strict: true });
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
		"Unknown attribute 'badattr'.",
	]);
	const events = analyzer.getCompletionsAtPosition(sourceFile.fileName, source.indexOf('@=') + 1);
	expect(events).toContainEqual(expect.objectContaining({ name: '@click', insert: 'click' }));
});
