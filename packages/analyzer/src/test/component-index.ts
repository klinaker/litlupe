import { expect } from 'vitest';

import { DefaultLitLupeContext } from '../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../lib/analyze/litlupe-config.js';
import { LitLupe } from '../lib/analyze/litlupe.js';
import { HtmlDataSourceKind } from '../lib/analyze/store/html-store/html-data-source-merged.js';
import { prepareAnalyzer } from './helpers/analyze.js';
import { compileFiles } from './helpers/compile-files.js';
import { create71Fixture } from './helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from './helpers/ts-test.js';

const app = '/app.ts';
const registration = '/widget.ts';
const map = '/map.ts';
const widget =
	'class Widget extends HTMLElement { shared = 1; registered = 1; } customElements.define("x-widget", Widget);';

tsTest(
	'Component index preserves registrations and distinct map members across replacements',
	() => {
		const text = 'html`<x-widget .shared=${1}></x-widget>`;';
		const files = new Map([
			[app, text],
			[registration, widget],
			[map, ''],
		]);
		const fixture =
			getCurrentCompilerBackend() === 'typescript71'
				? create71Fixture('', [...files], {
						noLib: false,
						lib: ['esnext', 'dom'],
						target: 'esnext',
					})
				: undefined;
		let program: ReturnType<typeof compileFiles>['program'] | undefined;
		const host = {
			compiler: fixture?.compiler,
			ts: getCurrentTsModule(),
			getProgram() {
				program ??= compileFiles(
					Array.from(files, ([fileName, text]) => ({ fileName, text })),
				).program;
				return program;
			},
		};
		const warm = new DefaultLitLupeContext(host);
		const config = makeConfig({ strict: true, rules: { 'no-missing-import': false } });
		warm.updateConfig(config);

		function observe(context: DefaultLitLupeContext) {
			const analyzer = new LitLupe(context);
			const tag = text.indexOf('x-widget') + 1;
			const member = text.indexOf('shared') + 1;
			const diagnostics = analyzer.getDiagnosticsInFile(app).map((d) => d.message);
			const target = (position: number) =>
				analyzer.getDefinitionAtPosition(app, position)?.targets[0].fileName;
			const completions = analyzer.getCompletionsAtPosition(app, member) ?? [];
			const edits = analyzer.getRenameLocationsAtPosition(app, tag);
			return {
				diagnostics,
				tag: target(tag),
				member: target(member),
				owner: context.definitionStore.getDefinitionForTagName('x-widget')?.sourceFile.fileName,
				properties: completions
					.map((c) => c.insert)
					.filter((name) => ['registered', 'extra', 'revised'].includes(name))
					.sort(),
				rename: edits.map(({ fileName, range }) => [fileName, range.start, range.end]).sort(),
			};
		}

		function check(stage: string, extra?: string, owner = registration) {
			const fresh = new DefaultLitLupeContext(host);
			fresh.updateConfig(config);
			const actual = observe(warm);
			expect.soft(actual, stage).toEqual(observe(fresh));
			expect.soft(actual, stage).toEqual({
				diagnostics: owner === map ? ["Type '1' is not assignable to 'string'"] : [],
				tag: owner,
				member: owner,
				owner,
				properties: [
					...(extra ? [extra] : []),
					...(owner === registration ? ['registered'] : []),
				].sort(),
				rename: [...files]
					.flatMap(([fileName, source]) =>
						Array.from(source.matchAll(/x-widget/g), (match) => [
							fileName,
							match.index,
							match.index + match[0].length,
						]),
					)
					.sort(),
			});
		}

		function replace(fileName: string, source: string | undefined) {
			if (source == null) {
				files.delete(fileName);
				fixture?.updateFiles([], [fileName]);
			} else {
				files.set(fileName, source);
				fixture?.updateFiles([[fileName, source]]);
			}
			program = undefined;
			warm.invalidateFiles([fileName]);
		}

		const contract =
			'class Contract extends HTMLElement { shared = ""; extra = 1; } interface HTMLElementTagNameMap { "x-widget": Contract }';
		check('registration only');
		replace(map, 'interface Widget { extra: number }');
		check('class augmentation', 'extra');
		replace(map, 'interface Widget { revised: number }');
		check('updated augmentation', 'revised');
		replace(map, '');
		check('removed augmentation');
		replace(map, 'interface HTMLElementTagNameMap { "x-widget": Widget }');
		check('add map for the same class');
		replace(map, '');
		check('remove only the same-class map');
		replace(map, contract);
		check('add map', 'extra');
		replace(registration, '// edit before the registration\n' + widget);
		check('edit registration', 'extra');
		replace(map, contract.replace('extra', 'revised'));
		check('modify map', 'revised');
		replace(map, '');
		check('remove map');
		replace(map, contract);
		check('re-add map', 'extra');
		replace(registration, '');
		check('remove registration', 'extra', map);
		replace(registration, widget);
		check('restore registration', 'extra');
		replace(
			map,
			contract.replace(
				'interface HTMLElementTagNameMap { "x-widget": Contract }',
				'customElements.define("x-widget", Contract);',
			),
		);
		check('tied registrations', 'extra');
		replace(registration, widget + '\n');
		check('edit last registration', 'extra');
		replace(map, undefined);
		check('delete map file');
	},
);

tsTest(
	'Replacing user HTML data restores diagnostics and retains built-ins and project declarations',
	() => {
		const text = [
			'html`<x-missing></x-missing><x-json></x-json>',
			'<button title="ok" custom-attr @custom-event=${() => {}}></button>',
			'<x-widget .registered=${1} custom-member></x-widget>',
			'<x-dep .supplied=${1}></x-dep>`;',
		].join('\n');
		const dependency = '/node_modules/example/index.d.ts';
		const { context } = prepareAnalyzer([
			{ fileName: app, text },
			{ fileName: registration, text: widget },
			{
				fileName: dependency,
				text: 'declare class Library extends HTMLElement { supplied: number; } interface HTMLElementTagNameMap { "x-dep": Library }',
			},
		]);
		const strict = makeConfig({
			strict: true,
			rules: { 'no-missing-import': false, 'no-unknown-event': true },
		});
		const configured = makeConfig({
			...strict,
			globalTags: ['x-missing', 'x-widget', 'x-dep', 'button'],
			globalAttributes: ['custom-attr', 'title'],
			globalEvents: ['custom-event'],
			customHtmlData: {
				version: 1.1,
				tags: [
					{ name: 'x-json', attributes: [] },
					{ name: 'x-widget', attributes: [{ name: 'custom-member' }] },
				],
			},
		});

		function observe(analyzer: LitLupe) {
			const diagnostics = analyzer
				.getDiagnosticsInFile(app)
				.map(({ location }) => text.slice(location.start, location.end))
				.sort();
			const target = (name: string) =>
				analyzer.getDefinitionAtPosition(app, text.indexOf(name) + 1)?.targets[0].fileName;
			const tags = analyzer.getCompletionsAtPosition(app, text.indexOf('x-missing') + 1) ?? [];
			return {
				diagnostics,
				tags: tags
					.map((t) => t.insert)
					.filter((name) => ['button', 'x-missing', 'x-json', 'x-widget', 'x-dep'].includes(name))
					.sort(),
				targets: [target('x-widget'), target('x-dep')],
			};
		}

		const warm = new LitLupe(context);
		for (const [stage, config] of [
			['baseline', strict],
			['configured', configured],
			['cleared', strict],
			['restored', configured],
		] as const) {
			context.updateConfig(config);
			const fresh = new DefaultLitLupeContext({
				compiler: context.compiler,
				ts: getCurrentTsModule(),
			});
			fresh.updateConfig(config);
			const actual = observe(warm);
			expect.soft(actual, stage).toEqual(observe(new LitLupe(fresh)));
			expect.soft(actual, stage).toEqual({
				diagnostics:
					config === configured
						? []
						: ['custom-attr', 'custom-event', 'custom-member', 'x-json', 'x-missing'],
				tags:
					config === configured
						? ['button', 'x-dep', 'x-json', 'x-missing', 'x-widget']
						: ['button', 'x-dep', 'x-widget'],
				targets: [registration, dependency],
			});
		}
	},
);

tsTest('Removing selected user tags through the public store preserves other layers', () => {
	const context = new DefaultLitLupeContext({
		compiler: prepareAnalyzer({ fileName: registration, text: widget }).context.compiler,
	});
	context.updateConfig(makeConfig({ globalTags: ['x-remove', 'x-keep', 'button', 'x-widget'] }));
	new LitLupe(context).getDiagnosticsInFile(registration);
	const store = context.htmlStore;
	expect(store.getHtmlTag('x-remove')).toBeDefined();
	store.forgetCollection(
		{ tags: ['x-remove', 'button', 'x-widget'], global: {} },
		HtmlDataSourceKind.USER,
	);
	expect(store.getHtmlTag('x-remove')).toBeUndefined();
	expect(store.getHtmlTag('x-keep')).toBeDefined();
	expect(store.getHtmlTag('button')?.builtIn).toBe(true);
	expect(store.getHtmlTag('x-widget')?.declaration?.sourceFile.fileName).toBe(registration);
});

for (const [kind, source] of [
	['separate runtime', widget],
	[
		'factory',
		'class Widget extends HTMLElement {} declare function createWidget(): typeof Widget; customElements.define("x-widget", createWidget());',
	],
] as const) {
	tsTest(`Importing only the type map does not load a ${kind} registration`, () => {
		const text = 'import "./map"; html`<x-widget></x-widget>`;';
		const { analyzer } = prepareAnalyzer(
			[
				{ fileName: app, text },
				{ fileName: map, text: 'interface HTMLElementTagNameMap { "x-widget": Widget }' },
				{ fileName: registration, text: source },
			],
			{ rules: { 'no-missing-import': true } },
		);
		expect(analyzer.getDiagnosticsInFile(app).map((d) => d.message)).toEqual([
			'Missing import for <x-widget>',
		]);
		const start = text.indexOf('x-widget');
		const fixes = analyzer.getCodeFixesAtPositionRange(app, { start, end: start + 7 });
		expect(fixes.flatMap((fix) => fix.actions.map((action) => action.newText))).toContain(
			'\nimport "./widget";\n',
		);
	});
}

tsTest('Removing the DOM library clears built-in declarations and inherited members', () => {
	const text = 'html`<button></button><x-widget></x-widget>`;';
	const host = {
		ts: getCurrentTsModule(),
		compiler: prepareAnalyzer({ fileName: app, text }).context.compiler,
	};
	const warm = new DefaultLitLupeContext(host);
	const observe = (context: DefaultLitLupeContext) => {
		new LitLupe(context).getDiagnosticsInFile(app);
		return ['button', 'x-widget'].map((name) =>
			[...context.htmlStore.getAllPropertiesForTag(name)].map((p) => p.name).sort(),
		);
	};
	const before = observe(warm);
	expect(before[0]).toContain('disabled');
	expect(before[1]).toContain('id');
	host.compiler =
		getCurrentCompilerBackend() === 'typescript71'
			? create71Fixture('', [[app, text]], { noLib: false, lib: ['esnext'] }).compiler
			: prepareAnalyzer({ fileName: app, text }, {}, { lib: ['lib.esnext.d.ts'] }).context.compiler;
	warm.invalidateFiles(undefined);
	const fresh = observe(new DefaultLitLupeContext(host));
	expect(fresh[0]).not.toContain('disabled');
	expect(fresh[1]).not.toContain('id');
	expect(observe(warm)).toEqual(fresh);
});

for (const parent of ['Base', 'Intermediate']) {
	tsTest(`Removing a Base augmentation invalidates a widget extending ${parent}`, () => {
		const augmentation = '/augmentation.ts';
		const compile = (text: string) =>
			prepareAnalyzer([
				{ fileName: app, text: 'html`<x-widget .extra=${1}></x-widget>`;' },
				{ fileName: '/base.ts', text: 'class Base extends HTMLElement {}' },
				{ fileName: augmentation, text },
				{
					fileName: registration,
					text: `class Intermediate extends Base {} class Widget extends ${parent} {} customElements.define("x-widget", Widget);`,
				},
			]).context.compiler;
		const host = {
			ts: getCurrentTsModule(),
			compiler: compile('interface Base { extra: number }'),
		};
		const config = makeConfig({ strict: true, rules: { 'no-missing-import': false } });
		const createAnalyzer = () => {
			const context = new DefaultLitLupeContext(host);
			context.updateConfig(config);
			const analyzer = new LitLupe(context);
			return {
				context,
				diagnostics: () => analyzer.getDiagnosticsInFile(app).map((d) => d.source),
			};
		};
		const warm = createAnalyzer();
		expect(warm.diagnostics()).toEqual([]);
		host.compiler = compile('');
		warm.context.invalidateFiles([augmentation]);
		const fresh = createAnalyzer().diagnostics();
		expect(fresh).toEqual(['no-unknown-property']);
		expect(warm.diagnostics()).toEqual(fresh);
	});
}

tsTest('Re-resolve restored heritage and undo across cancelled discovery', () => {
	const dependency = '/base.ts';
	const source =
		'import { Base } from "./base"; import {NAME} from "./name"; class Widget extends Base {} customElements.define(NAME, Widget); html`<x-widget .shared=${1}></x-widget>`;';
	const base = 'export class Base extends HTMLElement {shared = 1;}';
	const compile = (text: string, name = 'x-widget') =>
		prepareAnalyzer([
			{ fileName: app, text: source },
			{ fileName: dependency, text },
			{ fileName: '/name.ts', text: 'export const NAME = "' + name + '";' },
		]).context.compiler;
	const initial = compile(base);
	let polls = 0;
	const host = {
		ts: getCurrentTsModule(),
		compiler: initial,
		isCancellationRequested(): boolean {
			return (
				context.definitionStore.getDefinitionsInFile({ fileName: app })[0]?.tagName === 'x-other' &&
				++polls === 2
			);
		},
	};
	const context = new DefaultLitLupeContext(host);
	context.updateConfig(makeConfig({ strict: true }));
	const analyzer = new LitLupe(context);

	function update(compiler: typeof initial) {
		host.compiler = compiler;
		context.invalidateFiles([dependency, '/name.ts']);
		return analyzer.getDiagnosticsInFile(app).map((d) => d.message);
	}

	const expected = update(initial);
	expect(expected).toEqual([]);
	expect(update(compile(base.replace('export class', 'class')))).not.toEqual(expected);
	expect.soft(update(initial), 'restore base').toEqual(expected);
	expect(() => update(compile(base, 'x-other'))).toThrow();
	expect(polls).toBe(2);
	expect(update(initial), 'undo').toEqual(expected);
	expect(context.definitionStore.getDefinitionForTagName('x-widget')).toBeDefined();
});

for (const kind of ['named', 'default']) {
	tsTest(`A ${kind} re-export can change the class used by a surviving registration`, () => {
		const compile = (module: string) =>
			prepareAnalyzer([
				{ fileName: app, text: 'html`<x-widget .shared=${1}></x-widget>`;' },
				{
					fileName: registration,
					text: `import ${kind === 'named' ? '{Widget}' : 'Widget'} from "./index"; customElements.define("x-widget",Widget);`,
				},
				{
					fileName: '/index.ts',
					text:
						kind === 'named'
							? `export {Widget} from "./${module}";`
							: `import {Widget} from "./${module}"; export default Widget;`,
				},
				{ fileName: '/one.ts', text: 'export class Widget extends HTMLElement { shared=1; }' },
				{ fileName: '/two.ts', text: 'export class Widget extends HTMLElement { shared=""; }' },
			]).context.compiler;
		const host = { ts: getCurrentTsModule(), compiler: compile('one') };
		const warm = new DefaultLitLupeContext(host);
		const observe = (context: DefaultLitLupeContext) =>
			new LitLupe(context).getDiagnosticsInFile(app).map((d) => d.message);
		expect(observe(warm)).toEqual([]);
		host.compiler = compile('two');
		warm.invalidateFiles(['/index.ts']);
		const fresh = observe(new DefaultLitLupeContext(host));
		expect(fresh).toEqual(["Type '1' is not assignable to 'string'"]);
		expect(observe(warm)).toEqual(fresh);
	});
}
tsTest('An edit next to a tag map keeps unrelated map contributions intact', () => {
	const compile = (suffix: string) =>
		prepareAnalyzer([
			{
				fileName: app,
				text: 'interface HTMLElementTagNameMap {"x-button":HTMLButtonElement}' + suffix,
			},
			{ fileName: map, text: 'interface HTMLElementTagNameMap {"x-other":HTMLButtonElement}' },
		]).context.compiler;
	const host = { ts: getCurrentTsModule(), compiler: compile('') };
	const warm = new DefaultLitLupeContext(host);
	const analyzer = new LitLupe(warm);
	analyzer.getDiagnosticsInFile(app);
	const original = warm.definitionStore.getAnalysisResultForFile({ fileName: map });
	expect(original).toBeDefined();
	host.compiler = compile('\n// changed');
	warm.invalidateFiles([app]);
	analyzer.getDiagnosticsInFile(app);
	expect(original === warm.definitionStore.getAnalysisResultForFile({ fileName: map })).toBe(true);
});

tsTest('Removing a user file named my-lib.dom.d.ts keeps the compiler DOM declarations', () => {
	const view = { fileName: app, text: 'html`<button .disabled=${true}></button>`;' };
	const user = { fileName: '/my-lib.dom.d.ts', text: 'export {};' };
	const host = {
		ts: getCurrentTsModule(),
		compiler: prepareAnalyzer([view, user]).context.compiler,
	};
	const context = new DefaultLitLupeContext(host);
	context.updateConfig(makeConfig({ strict: true }));
	const analyzer = new LitLupe(context);
	expect(analyzer.getDiagnosticsInFile(app)).toEqual([]);
	host.compiler = prepareAnalyzer(view).context.compiler;
	context.invalidateFiles([user.fileName]);
	expect(analyzer.getDiagnosticsInFile(app)).toEqual([]);
});

tsTest('Comment edits beside exports keep unrelated cross-file registrations intact', () => {
	const compile = (text: string) =>
		prepareAnalyzer([
			{ fileName: app, text },
			{ fileName: '/class.ts', text: 'export class Widget extends HTMLElement {}' },
			{
				fileName: registration,
				text: 'import {Widget} from "./class"; customElements.define("x-widget",Widget);',
			},
		]).context.compiler;
	const host = { ts: getCurrentTsModule(), compiler: compile('export {};') };
	const context = new DefaultLitLupeContext(host);
	const analyzer = new LitLupe(context);

	function analyze() {
		analyzer.getDiagnosticsInFile(app);
		return context.definitionStore.getAnalysisResultForFile({ fileName: registration });
	}

	const original = analyze();
	expect(original).toBeDefined();

	function edit(text: string) {
		host.compiler = compile(text);
		context.invalidateFiles([app]);
		return analyze();
	}

	expect(edit('export {}; // comment') === original).toBe(true);
	expect(edit('const x = 1;') === original).toBe(true);
	const reexport = 'export { Widget } from "./class";';
	const updated = edit(reexport);
	expect(edit(reexport + ' // comment') === updated).toBe(true);
});
