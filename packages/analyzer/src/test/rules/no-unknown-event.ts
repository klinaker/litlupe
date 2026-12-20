import { expect } from 'vitest';

import { getCodeFixesAtRange, getDiagnostics, prepareAnalyzer } from '../helpers/analyze.js';
import { hasDiagnostic, hasNoDiagnostics } from '../helpers/assert.js';
import { tsTest } from '../helpers/ts-test.js';

tsTest("Don't report unknown events when 'no-unknown-event' is turned off", () => {
	const { diagnostics } = getDiagnostics("html`<input @foo='${console.log}' />`", {
		rules: { 'no-unknown-event': false },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Report unknown events on known element', () => {
	const { diagnostics } = getDiagnostics("html`<input @foo='${console.log}' />`", {
		rules: { 'no-unknown-event': true },
	});
	hasDiagnostic(diagnostics, 'no-unknown-event');
});

tsTest("Don't report known events", () => {
	const { diagnostics } = getDiagnostics("html`<input @click='${console.log}' />`", {
		rules: { 'no-unknown-event': true },
	});
	hasNoDiagnostics(diagnostics);
});

tsTest('Check listener names against DOM and component events and fix only the typo', () => {
	const source = `
		/** @fires item-saved */
		class SaveButton extends HTMLElement {
			cancel() { this.dispatchEvent(new CustomEvent("item-cancelled")); }
		}
		customElements.define("save-button", SaveButton);
		const handler = () => {};
		html\`<input @change=\${(e: Event) => {}} @click=\${handler} />
			<save-button @item-saved=\${handler} @item-cancelled=\${handler} @clik=\${handler}></save-button>\`;
	`;
	const config = { rules: { 'no-unknown-event': 'warn' } } as const;
	const { diagnostics } = getDiagnostics(source, config);
	hasDiagnostic(diagnostics, 'no-unknown-event');
	const [diagnostic] = diagnostics;
	expect(diagnostic.message).toBe("Unknown event 'clik'.");
	const { codeFixes, sourceFile } = getCodeFixesAtRange(source, diagnostic.location, config);
	expect(codeFixes).toHaveLength(1);
	expect(codeFixes[0].actions).toHaveLength(1);
	const [{ fileName, range, newText }] = codeFixes[0].actions;
	expect(fileName).toBe(sourceFile.fileName);
	expect(source.slice(0, range.start) + newText + source.slice(range.end)).toBe(
		source.replace('@clik', '@click'),
	);
	expect(diagnostic.suggestion).toContain('@fires clik');
});

tsTest('Preserve the spelling of a custom event in diagnostics and configuration advice', () => {
	const { diagnostics } = getDiagnostics('html`<button @OrderEdited=${console.log}></button>`', {
		rules: { 'no-unknown-event': true },
	});
	hasDiagnostic(diagnostics, 'no-unknown-event');
	expect(diagnostics[0].message).toBe("Unknown event 'OrderEdited'.");
	expect(diagnostics[0].suggestion).toContain('@fires OrderEdited');
	expect(diagnostics[0].suggestion).toContain("'OrderEdited' in 'globalEvents'");
});

tsTest('Leave interpolated event names untouched', () => {
	const source = 'const x = "mouse"; html`<input @pointer${x}down=${console.log} />`';
	const { analyzer, sourceFile } = prepareAnalyzer(source, { rules: { 'no-unknown-event': true } });
	hasNoDiagnostics(analyzer.getDiagnosticsInFile(sourceFile.fileName));
	const start = source.indexOf('pointer');
	expect(
		analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, { start, end: start + 7 }),
	).toEqual([]);
});

tsTest('Withhold corrections that would duplicate a listener or break the template', () => {
	const source = `
		const h = () => {};
		html\`<button @click=\${h} @clik=\${h}></button>
			<button @clik=\${h} @CLICK=\${h}></button>
			<input @itemDeleted=\${h} @closePanel=\${h} @customEvent=\${h} @itemUpdated=\${h} />\`;
	`;
	const { analyzer, sourceFile } = prepareAnalyzer(source, {
		rules: { 'no-unknown-event': true },
		globalEvents: ['item Deleted', 'close/Panel', 'custom`Event', 'item${n}Updated'],
	});
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	expect(diagnostics.map(({ location }) => source.slice(location.start, location.end))).toEqual([
		'clik',
		'clik',
		'itemDeleted',
		'closePanel',
		'customEvent',
		'itemUpdated',
	]);
	for (const diagnostic of diagnostics) {
		expect(diagnostic.source).toBe('no-unknown-event');
		expect(diagnostic.fixMessage).toBeUndefined();
		expect(analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, diagnostic.location)).toEqual(
			[],
		);
	}
});

tsTest("Don't report unknown events on unknown element", () => {
	const { diagnostics } = getDiagnostics(
		"html`<unknown-element @foo='${console.log}'></unknown-element>`",
		{
			rules: { 'no-unknown-event': true, 'no-unknown-tag-name': false },
		},
	);
	hasNoDiagnostics(diagnostics);
});
