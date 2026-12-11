import type { DocumentRegistry } from 'typescript';

import { resolve } from 'path';
import { expect, onTestFinished } from 'vitest';

import { DefaultLitLupeContext } from '../../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../../lib/analyze/litlupe-config.js';
import { LitLupe } from '../../lib/analyze/litlupe.js';
import { HtmlDocument } from '../../lib/analyze/parse/document/text-document/html-document/html-document.js';
import { create71Fixture } from '../helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from '../helpers/ts-test.js';

const directory = resolve('incremental-fixture');
const validConsumer = `
import "./element";
import type { Value } from "./types";
declare const value: Value;
html\`<x-value .value=\${value}></x-value>\`;
`;
const files = {
	'types.ts': `
export type Opaque<K, T> = T & { readonly __opaque__: K };
export type Id = Opaque<"Id", string>;
export interface Value { id: Id; node: Node | null; children: Value[]; }
`,
	'element.ts': `
import type { Value } from "./types";
export class ValueElement extends HTMLElement { value!: Value; }
customElements.define("x-value", ValueElement);
`,
	'consumer.ts': validConsumer,
};

function createFixture(input = files, registry?: DocumentRegistry) {
	const ts = getCurrentTsModule();
	let projectVersion = 0;
	const scripts = new Map(
		Object.entries(input).map(([name, text]) => [
			resolve(directory, name),
			{ snapshot: ts.ScriptSnapshot.fromString(text), version: text },
		]),
	);
	const host = {
		...ts.sys,
		getScriptFileNames: () => [...scripts.keys()],
		getScriptVersion: (name: string) => scripts.get(name)?.version ?? '0',
		getProjectVersion: () => String(projectVersion),
		getScriptSnapshot: (name: string) => {
			const snapshot = scripts.get(name)?.snapshot;
			if (snapshot != null) {
				return snapshot;
			}
			const text = ts.sys.readFile(name);
			return text == null ? undefined : ts.ScriptSnapshot.fromString(text);
		},
		getCompilationSettings: () => ({
			target: ts.ScriptTarget.ESNext,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			strict: true,
			lib: ['lib.dom.d.ts', 'lib.esnext.d.ts'],
		}),
		getCurrentDirectory: () => directory,
		useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
		getDefaultLibFileName: ts.getDefaultLibFilePath,
		fileExists: (name: string) => scripts.has(name) || ts.sys.fileExists(name),
		directoryExists: (name: string) => name === directory || ts.sys.directoryExists(name),
		readFile: (name: string) => {
			const snapshot = scripts.get(name)?.snapshot;
			return snapshot?.getText(0, snapshot.getLength()) ?? ts.sys.readFile(name);
		},
	};
	const service = ts.createLanguageService(host, registry);
	const fixture71 =
		getCurrentCompilerBackend() === 'typescript71'
			? create71Fixture(
					'',
					Object.entries(input).map(([name, text]) => [resolve(directory, name), text] as const),
					{
						noLib: false,
						lib: ['esnext', 'dom'],
						target: 'esnext',
						module: 'esnext',
						moduleResolution: 'bundler',
					},
				)
			: undefined;
	const context = new DefaultLitLupeContext({
		ts,
		compiler: fixture71?.compiler,
		getProgram: () => service.getProgram()!,
	});
	context.updateConfig(
		makeConfig({ strict: true, rules: { 'no-incompatible-property-type': 'off' } }),
	);
	const analyzer = new LitLupe(context);
	return {
		context,
		program: () => service.getProgram()!,
		dispose: () => {
			fixture71?.close();
			service.dispose();
		},
		sourceFile: (name: string) => service.getProgram()!.getSourceFile(resolve(directory, name))!,
		diagnostics: () =>
			analyzer.getDiagnosticsInFile(resolve(directory, 'consumer.ts')).map((d) => d.source),
		member: () =>
			context.htmlStore
				.getHtmlTag('x-value')!
				.properties.find((member) => member.name === 'value')!,
		edit(name: string, text: string) {
			projectVersion++;
			scripts.set(resolve(directory, name), {
				snapshot: ts.ScriptSnapshot.fromString(text),
				version: `${projectVersion}:${text}`,
			});
			fixture71?.updateFiles([[resolve(directory, name), text]]);
		},
	};
}

tsTest(
	'Incremental native types follow the checker while component declarations are reused',
	() => {
		const fixture = createFixture();
		onTestFinished(fixture.dispose);
		expect(fixture.diagnostics()).toEqual([]);
		const declarationFile = fixture.sourceFile('element.ts');
		const originalChecker = fixture.program().getTypeChecker();
		const member = fixture.member();
		const originalType = fixture.context.withOperation(declarationFile.fileName, () =>
			member.type!(fixture.context.operation),
		);
		fixture.context.withOperation(declarationFile.fileName, () => {
			expect(member.type!(fixture.context.operation)).toBe(
				fixture.context.operation.typeAt(
					fixture.context.operation.nodeAt(member.declaration!.node!)!,
				),
			);
		});

		fixture.edit('consumer.ts', `${validConsumer}\n// harmless edit`);
		expect(fixture.diagnostics()).toEqual([]);
		const checker = fixture.program().getTypeChecker();
		expect(checker).not.toBe(originalChecker);
		expect(fixture.sourceFile('element.ts')).toBe(declarationFile);
		expect(fixture.member()).toBe(member);
		fixture.context.withOperation(fixture.sourceFile('element.ts').fileName, () => {
			expect(member.type!(fixture.context.operation)).toBe(
				fixture.context.operation.typeAt(
					fixture.context.operation.nodeAt(member.declaration!.node!)!,
				),
			);
		});
		fixture.context.withOperation(declarationFile.fileName, () => {
			expect(member.type!(fixture.context.operation)).not.toBe(originalType);
			expect(member.type!(fixture.context.operation)).toBe(member.type!(fixture.context.operation));
		});
	},
);

tsTest('Incremental binding errors clear after repeated fixes', () => {
	const fixture = createFixture();
	onTestFinished(fixture.dispose);
	expect(fixture.diagnostics()).toEqual([]);
	for (let edit = 0; edit < 3; edit++) {
		fixture.edit('consumer.ts', validConsumer.replace('${value}', '${42}'));
		expect(fixture.diagnostics()).toEqual(['no-incompatible-type-binding']);
		fixture.edit('consumer.ts', validConsumer);
		expect(fixture.diagnostics()).toEqual([]);
	}
});

tsTest('Dependency-only edits refresh binding targets in unchanged templates', () => {
	const fixture = createFixture({
		...files,
		'types.ts': 'export type Value = string;',
		'consumer.ts': validConsumer.replace('declare const value: Value;', 'const value = "text";'),
	});
	onTestFinished(fixture.dispose);
	expect(fixture.diagnostics()).toEqual([]);
	const consumerFile = fixture.sourceFile('consumer.ts');
	const declarationFile = fixture.sourceFile('element.ts');
	const { context } = fixture;
	const document = context.withOperation(consumerFile.fileName, () =>
		context.documentStore
			.getDocumentsInFile(consumerFile.fileName, context.config, context.operation)
			.find((document) => document instanceof HtmlDocument)!,
	);
	const reusedDocumentDiagnostics = () =>
		context.withOperation(consumerFile.fileName, () =>
			context.rules.getDiagnosticsFromDocument(document, context).map((d) => d.source),
		);
	expect(reusedDocumentDiagnostics()).toEqual([]);
	fixture.edit('types.ts', 'export type Value = number;');
	expect(fixture.diagnostics()).toEqual(['no-incompatible-type-binding']);
	expect(reusedDocumentDiagnostics()).toEqual(['no-incompatible-type-binding']);
	expect(fixture.sourceFile('consumer.ts')).toBe(consumerFile);
	expect(fixture.sourceFile('element.ts')).toBe(declarationFile);
	fixture.edit('types.ts', 'export type Value = string;');
	expect(fixture.diagnostics()).toEqual([]);
	expect(reusedDocumentDiagnostics()).toEqual([]);
});

tsTest('Generic opaque bindings remain current across edits', () => {
	const consumer = `
import "./element";
import type { Value, Id } from "./types";
declare const values: Value[];
declare const value: Value;
declare const wrong: Id;
html\`<x-values .items=\${values} .selected=\${value}></x-values>\`;
`;
	const fixture = createFixture({
		...files,
		'element.ts': `
export class ValuesElement<T> extends HTMLElement { items!: T[]; selected?: T; }
customElements.define("x-values", ValuesElement);
`,
		'consumer.ts': consumer,
	});
	onTestFinished(fixture.dispose);
	expect(fixture.diagnostics()).toEqual([]);
	for (let edit = 0; edit < 2; edit++) {
		fixture.edit('consumer.ts', consumer.replace('${value}', '${wrong}'));
		expect(fixture.diagnostics()).toEqual(['no-incompatible-type-binding']);
		fixture.edit('consumer.ts', consumer);
		expect(fixture.diagnostics()).toEqual([]);
	}
});

tsTest('Incremental bindings preserve setter write types and merged native declarations', () => {
	const consumer =
		'import "./element"; html`<x-value .value=${"text"}></x-value><input .part=${"part-name"}>`;';
	const fixture = createFixture({
		...files,
		'element.ts': `
export class ValueElement extends HTMLElement {
 get value(): HTMLElement { return this; }
 set value(value: HTMLElement | string) {}
}
customElements.define("x-value", ValueElement);
`,
		'consumer.ts': consumer,
	});
	onTestFinished(fixture.dispose);
	expect(fixture.diagnostics()).toEqual([]);
	fixture.edit('consumer.ts', consumer.replace('${"text"}', '${42}'));
	expect(fixture.diagnostics()).toEqual(['no-incompatible-type-binding']);
	fixture.edit('consumer.ts', consumer);
	expect(fixture.diagnostics()).toEqual([]);
});

tsTest('Interleaved analyzers can share declarations without sharing checker-owned types', () => {
	const registry = getCurrentTsModule().createDocumentRegistry(true, directory);
	const first = createFixture(files, registry);
	const second = createFixture(files, registry);
	onTestFinished(first.dispose);
	onTestFinished(second.dispose);
	expect(first.diagnostics()).toEqual([]);
	expect(second.diagnostics()).toEqual([]);
	expect(first.sourceFile('element.ts')).toBe(second.sourceFile('element.ts'));
	expect(first.program().getTypeChecker()).not.toBe(second.program().getTypeChecker());
	const firstType = first.context.withOperation(first.sourceFile('element.ts').fileName, () =>
		first.member().type!(first.context.operation),
	);
	second.context.withOperation(second.sourceFile('element.ts').fileName, () => {
		expect(() => second.context.operation.typeText(firstType)).toThrow();
	});
	for (const fixture of [first, second, first, second]) {
		fixture.edit('consumer.ts', `${validConsumer}\n// edit`);
		expect(fixture.diagnostics()).toEqual([]);
		const member = fixture.member();
		fixture.context.withOperation(fixture.sourceFile('element.ts').fileName, () => {
			expect(member.type!(fixture.context.operation)).toBe(
				fixture.context.operation.typeAt(
					fixture.context.operation.nodeAt(member.declaration!.node!)!,
				),
			);
		});
	}
});

tsTest('Directive lookup caches follow checker changes when only a dependency changes', () => {
	const fixture = createFixture({
		...files,
		'types.ts': 'declare const nothing: unique symbol; export type Value = typeof nothing;',
		'consumer.ts': validConsumer.replace(
			'<x-value .value=${value}></x-value>',
			'<input maxlength=${value}>',
		),
	});
	onTestFinished(fixture.dispose);
	expect(fixture.diagnostics()).toEqual([]);
	fixture.edit('types.ts', 'export type Value = string;');
	expect(fixture.diagnostics().includes('no-incompatible-type-binding')).toBe(true);
	fixture.edit(
		'types.ts',
		'declare const nothing: unique symbol; export type Value = typeof nothing;',
	);
	expect(fixture.diagnostics()).toEqual([]);
});
