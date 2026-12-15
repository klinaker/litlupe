import { expect } from 'vitest';

import type { LitRenameLocation } from '../lib/analyze/types/lit-rename-location.js';

import { DefaultLitLupeContext } from '../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../lib/analyze/litlupe-config.js';
import { LitLupe } from '../lib/analyze/litlupe.js';
import { prepareAnalyzer } from './helpers/analyze.js';
import { compileFiles } from './helpers/compile-files.js';
import { create71Fixture } from './helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from './helpers/ts-test.js';

function assertPlain(value: unknown): void {
	if (value == null || typeof value !== 'object') {
		if (typeof value === 'function') {
			throw new Error('Result contains a callback');
		}
		return;
	}
	if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) {
		throw new Error('Result contains a class instance');
	}
	if ('compilerHandle' in value) {
		throw new Error('Result contains a compiler handle');
	}
	for (const child of Object.values(value)) {
		assertPlain(child);
	}
}

tsTest('Public file-name entry points capture one operation and return plain data', () => {
	const text =
		'class PlainElement extends HTMLElement { value: "a" | "b" = "a"; } customElements.define("x-plain", PlainElement); html`<x-plain .value=${"a"}></x-plain>`;';
	const {
		program,
		sourceFile,
		context: preparedContext,
	} = prepareAnalyzer({ fileName: 'plain.ts', text });
	const compiler = preparedContext.compiler;
	let captures = 0;
	const context = new DefaultLitLupeContext({
		getProgram: () => program,
		ts: getCurrentTsModule(),
		compiler: {
			withOperation(callback) {
				captures++;
				return compiler.withOperation(callback);
			},
		},
	});
	context.updateConfig(makeConfig({ strict: true }));
	const analyzer = new LitLupe(context);
	const position = text.indexOf('<x-plain') + 4;
	const methods = [
		() => analyzer.getDiagnosticsInFile(sourceFile.fileName),
		() => analyzer.getCompletionsAtPosition(sourceFile.fileName, position),
		() => analyzer.getCompletionDetailsAtPosition(sourceFile.fileName, position, 'x-plain'),
		() => analyzer.getQuickInfoAtPosition(sourceFile.fileName, position),
		() => analyzer.getDefinitionAtPosition(sourceFile.fileName, position),
		() => analyzer.getRenameInfoAtPosition(sourceFile.fileName, position),
		() => analyzer.getRenameLocationsAtPosition(sourceFile.fileName, position),
		() => analyzer.getClosingTagAtPosition(sourceFile.fileName, position),
		() =>
			analyzer.getCodeFixesAtPositionRange(sourceFile.fileName, { start: position, end: position }),
		() =>
			analyzer.getFormatEditsInFile(sourceFile.fileName, { tabSize: 2, convertTabsToSpaces: true }),
		() => analyzer.indexFile(sourceFile.fileName),
	];
	for (const method of methods) {
		const before = captures;
		const result = method();
		expect(captures).toBe(before + 1);
		expect(() => assertPlain(result)).not.toThrow();
		expect(() => context.operation).toThrow();
	}
	const definition = analyzer.getDefinitionAtPosition(sourceFile.fileName, position)!;
	expect(definition.targets[0].fileName).toBe(sourceFile.fileName);
	expect(text.slice(definition.targets[0].range.start, definition.targets[0].range.end)).toBe(
		'PlainElement',
	);
	const setup = context.setContextBase.bind(context);
	context.setContextBase = () => {
		throw new Error('setup failed');
	};
	expect(() => analyzer.getCompletionsAtPosition(sourceFile.fileName, position)).toThrow(
		'setup failed',
	);
	expect(() => context.operation).toThrow();
	context.setContextBase = setup;
	expect(() => analyzer.getCompletionsAtPosition(sourceFile.fileName, position)).not.toThrow();
});

tsTest('Component metadata is invalidated when a file changes or disappears', () => {
	const element = {
		fileName: '/element.ts',
		text: 'class PlainElement extends HTMLElement {} customElements.define("x-plain", PlainElement);',
	};
	const consumer = { fileName: '/consumer.ts', entry: true, text: 'html`<x-plain></x-plain>`;' };
	let { program } = compileFiles([element, consumer]);
	const fixture71 =
		getCurrentCompilerBackend() === 'typescript71'
			? create71Fixture(
					'',
					[
						[element.fileName, element.text],
						[consumer.fileName, consumer.text],
					],
					{
						noLib: false,
						lib: ['esnext', 'dom'],
						target: 'esnext',
					},
				)
			: undefined;
	const context = new DefaultLitLupeContext({
		compiler: fixture71?.compiler,
		getProgram: () => program,
		ts: getCurrentTsModule(),
	});
	const analyzer = new LitLupe(context);
	analyzer.getCompletionsAtPosition(consumer.fileName, consumer.text.indexOf('x-plain') + 2);
	expect(context.htmlStore.getHtmlTag('x-plain')).toBeTruthy();
	program = compileFiles([
		{ ...element, text: element.text.replaceAll('x-plain', 'x-other') },
		consumer,
	]).program;
	fixture71?.updateFiles([[element.fileName, element.text.replaceAll('x-plain', 'x-other')]]);
	analyzer.getCompletionsAtPosition(consumer.fileName, consumer.text.indexOf('x-plain') + 2);
	expect(context.htmlStore.getHtmlTag('x-plain')).toBeFalsy();
	expect(context.htmlStore.getHtmlTag('x-other')).toBeTruthy();
	program = compileFiles(consumer).program;
	fixture71?.updateFiles([], [element.fileName]);
	analyzer.getCompletionsAtPosition(consumer.fileName, consumer.text.indexOf('x-plain') + 2);
	expect(context.htmlStore.getHtmlTag('x-other')).toBeFalsy();
});

function applyRename(text: string, edits: LitRenameLocation[], newName: string): string {
	for (const { range } of edits.toSorted((a, b) => b.range.start - a.range.start)) {
		text = text.slice(0, range.start) + newName + text.slice(range.end);
	}
	return text;
}

tsTest(
	'Tag rename covers decorator, separate type map and templates without touching strings',
	() => {
		const files = [
			{
				fileName: '/button.ts',
				text: "@customElement('save-button') class SaveButton extends HTMLElement {}",
			},
			{
				fileName: '/types.ts',
				text: "interface HTMLElementTagNameMap { 'save-button': SaveButton }",
			},
			{ fileName: '/other.ts', text: 'html`<save-button></save-button >`;' },
			{
				fileName: '/app.ts',
				entry: true,
				text: 'html`<save-button .busy=${true}></save-button>`; "save-button";',
			},
		];
		const { analyzer, sourceFile } = prepareAnalyzer(files);
		const edits = analyzer.getRenameLocationsAtPosition(
			sourceFile.fileName,
			sourceFile.text.indexOf('save-button') + 1,
		);
		for (const file of files.slice(0, 2)) {
			expect(
				analyzer.getRenameLocationsAtPosition(file.fileName, file.text.indexOf('save-button') + 1),
			).toEqual(edits);
		}
		expect(
			analyzer.getRenameLocationsAtPosition(
				sourceFile.fileName,
				sourceFile.text.lastIndexOf('save-button') + 1,
			),
		).toEqual([]);
		for (const { fileName, text } of files) {
			const changes = edits.filter((edit) => edit.fileName === fileName);
			const result = applyRename(text, changes, 'save-confirm');
			expect(result, fileName).toBe(text.replaceAll(/save-button(?!")/g, 'save-confirm'));
		}
	},
);

tsTest(
	'Tag rename tracks qualified registrations and import-type keys independently of class resolution',
	() => {
		const fileName = '/app.ts';
		const text = [
			'import * as components from "./widget";',
			'customElements.define("x-ns", components.Widget);',
			'globalThis.customElements.define("x-global", class Global extends HTMLElement {});',
			'customElements.define("x-factory", makeElement());',
			'declare global { interface HTMLElementTagNameMap { "x-mapped": import("./widget").Widget } }',
			'html`<x-ns></x-ns><x-global></x-global><x-factory></x-factory><x-mapped></x-mapped><x-origin></x-origin>`;',
		].join('\n');
		const widget = { fileName: '/widget.ts', text: 'export class Widget extends HTMLElement {}' };
		const { analyzer } = prepareAnalyzer([{ fileName, text }, widget]);
		for (const tag of ['x-ns', 'x-global', 'x-factory', 'x-mapped']) {
			const position = text.lastIndexOf(tag) + 1;
			const edits = analyzer.getRenameLocationsAtPosition(fileName, position, 'x-new');
			expect.soft(applyRename(text, edits, 'x-new'), tag).toBe(text.replaceAll(tag, 'x-new'));
			expect
				.soft(
					analyzer.getRenameLocationsAtPosition(fileName, text.indexOf('x-origin') + 1, tag),
					tag,
				)
				.toEqual([]);
			if (tag === 'x-factory') {
				continue;
			}
			const target = analyzer.getDefinitionAtPosition(fileName, position)?.targets[0];
			const source = tag === 'x-global' ? text : widget.text;
			expect.soft(target?.fileName, tag).toBe(tag === 'x-global' ? fileName : widget.fileName);
			expect
				.soft(target && source.slice(target.range.start, target.range.end), tag)
				.toBe(tag === 'x-global' ? 'Global' : 'Widget');
		}
	},
);

tsTest('Tag rename uses the source width of escaped registrations', () => {
	const text =
		'class Button extends HTMLElement {} customElements.define("save\\u002Dbutton", Button); html`<save-button></save-button>`;';
	const { analyzer, sourceFile } = prepareAnalyzer({ fileName: '/escaped.ts', text });
	const ranges = analyzer.getRenameLocationsAtPosition(
		sourceFile.fileName,
		text.indexOf('<save-button') + 2,
	);
	expect(ranges.map(({ range }) => text.slice(range.start, range.end)).sort()).toEqual([
		'save-button',
		'save-button',
		'save\\u002Dbutton',
	]);
});

tsTest('Tag rename rejects the entire edit for an unterminated registration', () => {
	const text = [
		'class Widget extends HTMLElement {}',
		'customElements.define("x-widget',
		', Widget);',
		'html`<x-widget></x-widget>`;',
	].join('\n');
	const { analyzer, sourceFile } = prepareAnalyzer({ fileName: '/incomplete.ts', text });
	const { fileName } = sourceFile;
	const registration = text.indexOf('x-widget') + 1;
	expect.soft(analyzer.getRenameInfoAtPosition(fileName, registration)).toBeUndefined();
	for (const position of [registration, text.lastIndexOf('x-widget') + 1]) {
		expect.soft(analyzer.getRenameLocationsAtPosition(fileName, position)).toEqual([]);
	}
});

tsTest('Tag rename distinguishes literal names from matching virtual substitutions', () => {
	// The first ${n} in each template is parsed as __0_, a valid literal name suffix.
	const text = [
		'class Widget extends HTMLElement {}',
		'customElements.define("x\\u002D__0_", Widget);',
		'html`<x-${n}></x-${n}>`;',
		'html`<x-${n}></x-__0_>`;',
		'html`<x-__0_></x-${n}>`;',
		'html`<X-__0_ .value=${n}></x-__0_ >`; "x-__0_";',
	].join('\n');
	const { analyzer, sourceFile } = prepareAnalyzer({ fileName: '/dynamic.ts', text });
	const { fileName } = sourceFile;
	for (const position of [text.indexOf('x-${n}'), text.lastIndexOf('x-${n}')]) {
		expect.soft(analyzer.getRenameInfoAtPosition(fileName, position + 1)).toBeUndefined();
		expect.soft(analyzer.getRenameLocationsAtPosition(fileName, position + 1)).toEqual([]);
	}
	const expected = [
		'class Widget extends HTMLElement {}',
		'customElements.define("x-renamed", Widget);',
		'html`<x-${n}></x-${n}>`;',
		'html`<x-${n}></x-renamed>`;',
		'html`<x-renamed></x-${n}>`;',
		'html`<x-renamed .value=${n}></x-renamed >`; "x-__0_";',
	].join('\n');
	for (const position of [
		text.indexOf('x\\u002D'),
		text.indexOf('X-__0_'),
		text.indexOf('x-__0_'),
		text.indexOf('x-__0_ >'),
	]) {
		expect
			.soft(analyzer.getRenameInfoAtPosition(fileName, position + 1)?.range.start)
			.toBe(position);
		const edits = analyzer.getRenameLocationsAtPosition(fileName, position + 1);
		expect.soft(applyRename(text, edits, 'x-renamed')).toBe(expected);
	}
});

tsTest('Tag rename finds nested template contents from inside and outside', () => {
	const text =
		'html`<x-outer></x-outer><template><template><x-outer></x-outer></template></template>`';
	const { analyzer, sourceFile } = prepareAnalyzer({ fileName: '/nested.ts', text });
	const starts = Array.from(text.matchAll(/x-outer/g), (match) => match.index);
	for (const position of [starts[0], starts[2]]) {
		const edits = analyzer.getRenameLocationsAtPosition(sourceFile.fileName, position + 1);
		expect(edits.map((edit) => edit.range.start)).toEqual(starts);
	}
});

tsTest('Tag rename traverses implied table bodies from inside and outside the table', () => {
	const text = 'html`<x-row></x-row><table><tr><td><x-row></x-row></td></tr></table>`';
	const { analyzer, sourceFile } = prepareAnalyzer({ fileName: '/table.ts', text });
	const starts = Array.from(text.matchAll(/x-row/g), (match) => match.index);
	for (const position of [starts[0], starts[2]]) {
		const edits = analyzer.getRenameLocationsAtPosition(sourceFile.fileName, position + 1);
		expect(edits.map((edit) => edit.range.start)).toEqual(starts);
	}
});

tsTest('Tag rename includes suppressed elements and their children but excludes comments', () => {
	const live = 'html`<!-- @ts-ignore --><x-live><x-live></x-live></x-live><x-live></x-live>';
	const text = [
		live + '<!-- <x-live></x-live> -->`;',
		'// html`<x-live></x-live>`;',
		'/* html`<x-live></x-live>`; */',
	].join('\n');
	const { analyzer, sourceFile } = prepareAnalyzer(
		{ fileName: '/comments.ts', text },
		{ rules: { 'no-unknown-tag-name': true } },
	);
	const starts = Array.from(live.matchAll(/x-live/g), (match) => match.index);
	const diagnostics = analyzer.getDiagnosticsInFile(sourceFile.fileName);
	expect(
		diagnostics.filter((d) => d.source === 'no-unknown-tag-name').map((d) => d.location.start),
	).toEqual([starts[4]]);
	for (const position of [starts[0], starts[4]]) {
		const edits = analyzer.getRenameLocationsAtPosition(sourceFile.fileName, position + 1);
		expect(applyRename(text, edits, 'x-updated')).toBe(
			live.replaceAll('x-live', 'x-updated') + text.slice(live.length),
		);
	}
	expect(
		analyzer.getRenameLocationsAtPosition(
			sourceFile.fileName,
			text.indexOf('x-live', live.length) + 1,
		),
	).toEqual([]);
});
