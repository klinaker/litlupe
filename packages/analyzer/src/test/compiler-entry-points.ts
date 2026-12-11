import { expect } from 'vitest';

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
