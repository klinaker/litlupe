import type { TestContext } from 'vitest';
import type { CodeAction, Diagnostic, Location, TextEdit } from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';

import type { CodeActionPlan, DocumentSnapshot } from '../lib/worker-protocol.js';

import { AnalysisEngine } from '../lib/analysis-engine.js';
import { translateCodeActions } from '../lib/translate.js';
import { startStdioClient } from './stdio-client.js';

type Style = 'js' | 'ts' | 'legacy' | 'standard';

const modules = resolve(import.meta.dirname, '../node_modules');
const description = '/** A widget.\n * @slot right\n * @fires ready\n * @attr {String} previous\n';
const imports =
	"import { LitElement } from 'lit';\nimport { customElement } from 'lit/decorators.js';\n@customElement('x-widget')\n";
const plainClass =
	"export class Widget extends HTMLElement {\n  initial = Reflect.get(this, 'numItems') ?? 0;\n}\n";
const litClass =
	'export class Widget extends LitElement {\n  // Keep the method comment.\n  render() { return null; }\n}\n';
const template =
	'const n = 3;\nhtml`<x-widget item-id="abc" ?is-busy=${true} .numItems=${n}></x-widget>`;';

function fixture(t: TestContext, style: Style) {
	const dir = mkdtempSync(join(tmpdir(), 'litlupe-binding-'));
	t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	symlinkSync(modules, join(dir, 'node_modules'), 'junction');
	const plain = style === 'js' || style === 'ts';
	const legacy = style === 'legacy';
	const path = (name: string) => join(dir, name);
	const uri = (name: string) => pathToFileURL(path(name)).href;
	const name = style === 'js' ? 'element.js' : 'element.ts';
	const source = plain
		? (style === 'js' ? '' : description + ' */\n') + plainClass
		: imports + litClass;
	const view = `import './${plain ? 'register' : 'element'}.js';\nimport {html} from 'lit';\n${template}`;
	const config = path('tsconfig.json');
	writeFileSync(
		config,
		JSON.stringify({
			compilerOptions: {
				strict: true,
				exactOptionalPropertyTypes: true,
				allowJs: true,
				checkJs: true,
				skipLibCheck: true,
				target: 'ES2022',
				module: 'ESNext',
				moduleResolution: 'Bundler',
				experimentalDecorators: legacy,
				useDefineForClassFields: !legacy,
				outDir: 'out',
			},
			include: ['*.ts', '*.js'],
		}),
	);
	writeFileSync(path('package.json'), '{"type":"module"}');
	writeFileSync(path(name), source);
	writeFileSync(path('app.ts'), view);
	if (plain) {
		writeFileSync(
			path('register.ts'),
			"import {Widget} from './element.js'; customElements.define('x-widget',Widget);",
		);
	}
	const app = { uri: uri('app.ts'), version: 1, languageId: 'typescript', text: view };
	const element = {
		uri: uri(name),
		version: 1,
		languageId: style === 'js' ? 'javascript' : 'typescript',
		text: source,
	};
	return { app, element, source, view, config, dir, path, uri, plain, name };
}

function expected(style: Style) {
	if (style === 'ts' || style === 'js') {
		const head = style === 'ts' ? description : '/**\n';
		return (
			head +
			' * @attr {String} item-id\n * @attr {Boolean} is-busy\n * @prop {Number} numItems\n */\n' +
			plainClass
		);
	}
	const standard = style === 'standard';
	const fields = [
		"  @property({ type: String, attribute: 'item-id' })",
		standard ? '  accessor itemId: string | undefined;' : '  itemId?: string;',
		"  @property({ type: Boolean, attribute: 'is-busy' })",
		standard ? '  accessor isBusy = false;' : '  isBusy = false;',
		'  @property({ attribute: false })',
		standard ? '  accessor numItems: number | undefined;' : '  numItems?: number;',
	];
	return (
		imports.replace('{ customElement', '{ property, customElement') +
		litClass.replace('  //', fields.join('\n') + '\n  //')
	);
}

function compile(dir: string, backend: string) {
	const compiler = backend === 'automatic' ? 'typescript-7.1' : 'typescript';
	execFileSync(process.execPath, [join(modules, compiler, 'bin/tsc'), '-p', 'tsconfig.json'], {
		cwd: dir,
	});
}

function checkRuntime(dir: string, plain: boolean) {
	// A new process gives each generated class its own Lit custom element registry.
	execFileSync(
		process.execPath,
		[
			'--input-type=module',
			'--eval',
			plain
				? `
		import assert from 'node:assert/strict';
		globalThis.HTMLElement = class {};
		const { Widget } = await import('./out/element.js');
		const el = new Widget();
		assert.equal(el.initial, 0);
		assert.equal(el.numItems, undefined);
		el.numItems = 4;
		assert.equal(el.numItems, 4);
		assert.equal(Object.hasOwn(el, 'numItems'), false);
		assert.equal(new Widget().numItems, undefined);
	`
				: `
		import assert from 'node:assert/strict';
		import {Widget} from './out/element.js';
		assert.deepEqual(Widget.observedAttributes.sort(),['is-busy','item-id']);
		const el = new Widget();
		assert.equal(el.isBusy,false);
		el.attributeChangedCallback('is-busy',null,'');
		assert.equal(el.isBusy,true);
		el.attributeChangedCallback('is-busy','',null);
		assert.equal(el.isBusy,false);
		el.attributeChangedCallback('item-id',null,'abc');
		assert.equal(el.itemId,'abc');
		const updates=[];
		const request=el.requestUpdate;
		el.requestUpdate=function(name,...args){updates.push(name);return request.call(this,name,...args)};
		el.numItems=4;
		assert.equal(el.numItems,4);
		assert.ok(updates.includes('numItems'));
	`,
		],
		{ cwd: dir },
	);
}

function analyze(
	engine: AnalysisEngine,
	docs: DocumentSnapshot[],
	op: 'diagnostics' | 'codeAction',
	params: unknown,
) {
	const result = engine.run(op, params, docs, { strict: true }, () => false);
	if (op === 'diagnostics') {
		return result as Diagnostic[];
	}
	const open = docs.map(({ uri, version, text, languageId }) =>
		TextDocument.create(uri, languageId, version, text),
	);
	return translateCodeActions(result as CodeActionPlan | null, open, false);
}

function apply(doc: DocumentSnapshot, edits: TextEdit[]) {
	const current = TextDocument.create(doc.uri, doc.languageId, doc.version, doc.text);
	doc.text = TextDocument.applyEdits(current, edits);
	doc.version++;
}

for (const backend of ['typescript6', 'automatic'] as const) {
	for (const style of ['js', 'ts', 'legacy', 'standard'] as const) {
		test(
			`${backend} applies and reverses typed ${style} fixes and compiles the result`,
			{ timeout: 30_000 },
			(t) => {
				const { config, app, element, source, view, dir, path, plain, name } = fixture(t, style);
				const engine = new AnalysisEngine(config, () => {}, backend);
				t.onTestFinished(() => engine.dispose());
				const docs = [app];
				const run = (op: 'diagnostics' | 'codeAction', params: unknown) =>
					analyze(engine, docs, op, params);
				const diagnostics = (doc = app) => run('diagnostics', { uri: doc.uri }) as Diagnostic[];
				const actions = (d: Diagnostic) =>
					run('codeAction', {
						textDocument: { uri: app.uri },
						range: d.range,
						context: { diagnostics: [d] },
					}) as CodeAction[];
				const before = diagnostics();
				assert.equal(engine.backendKind, backend === 'automatic' ? 'typescript71' : backend);
				assert.deepEqual(
					before.map((d) => d.source?.match(/no-unknown-\w+/)?.[0]),
					['no-unknown-attribute', 'no-unknown-attribute', 'no-unknown-property'],
				);
				const titles = plain
					? [
							"Document attribute 'item-id: string' on Widget",
							"Document attribute 'is-busy: boolean' on Widget",
							"Document property 'numItems: number' on Widget",
						]
					: [
							"Add reactive property 'itemId: string' to Widget",
							"Add reactive property 'isBusy: boolean' to Widget",
							"Add reactive property 'numItems: number' to Widget",
						];
				for (const [i, d] of before.entries()) {
					const fix = actions(d).at(-1);
					assert.equal(fix?.title, titles[i]);
					assert.equal(fix.kind, 'quickfix');
					const changes = fix.edit!.changes!;
					assert.deepEqual(Object.keys(changes), [element.uri]);
					assert.equal(changes[element.uri].length, !plain && i === 0 ? 2 : 1);
					apply(element, changes[element.uri]);
					if (i === 0) {
						docs.push(element);
					}
					assert.deepEqual(diagnostics(), before.slice(i + 1));
					assert.deepEqual(actions(d), []);
				}
				assert.equal(element.text, expected(style));
				assert.equal(app.text, view);
				assert.deepEqual(diagnostics(element), []);
				app.text = view.replace('${n}', '${"wrong"}');
				app.version++;
				assert.match(diagnostics()[0].source!, /no-incompatible-type-binding/);
				app.text = view;
				app.version++;
				const result = element.text;
				element.text = source;
				element.version++;
				assert.deepEqual(diagnostics(), before);
				writeFileSync(path(name), result);
				compile(dir, backend);
				if (plain) {
					const fix = actions(before[2]).find(
						(a) => a.title === "Add getter and setter 'numItems: number' to Widget",
					);
					assert.ok(fix);
					apply(element, fix.edit!.changes![element.uri]);
					assert.deepEqual(diagnostics(), before.slice(0, 2));
					app.text = view.replace('${n}', '${"wrong"}');
					app.version++;
					assert.match(diagnostics().at(-1)!.source!, /no-incompatible-type-binding/);
					writeFileSync(path(name), element.text);
					compile(dir, backend);
				}
				checkRuntime(dir, plain);
			},
		);
	}
}

async function openServer(t: TestContext, dir: string, compilerBackend: string) {
	const stdio = startStdioClient();
	t.onTestFinished(() => stdio.dispose());
	const { client } = stdio;
	const backends = new Set<string>();
	client.onNotification('litlupe/project', ({ backend }) => {
		if (backend) {
			backends.add(backend);
		}
	});
	await client.sendRequest('initialize', {
		processId: null,
		rootUri: pathToFileURL(dir).href,
		capabilities: {
			experimental: { litlupe: 1 },
			workspace: { workspaceEdit: { documentChanges: true } },
		},
		initializationOptions: { compilerBackend, strict: true },
	});
	await client.sendNotification('initialized', {});
	const open = async (document: DocumentSnapshot) => {
		const ready = stdio.nextDiagnostics(document.uri);
		await client.sendNotification('textDocument/didOpen', { textDocument: document });
		const { diagnostics } = await ready;
		assert.deepEqual(
			[...backends],
			[compilerBackend === 'automatic' ? 'typescript71' : compilerBackend],
		);
		return diagnostics;
	};
	return { ...stdio, open };
}

for (const compilerBackend of ['typescript6', 'automatic'] as const) {
	test(`${compilerBackend} drops edits when disk has changed ahead of the watcher`, (t) => {
		const { config, app, element, name, path } = fixture(t, 'ts');
		const engine = new AnalysisEngine(config, () => {}, compilerBackend);
		t.onTestFinished(() => engine.dispose());
		const run = (op: 'diagnostics' | 'codeAction', params: unknown) =>
			analyze(engine, [app], op, params);
		const diagnostic = (run('diagnostics', { uri: app.uri }) as Diagnostic[])[2];
		const edits = () => {
			const fixes = run('codeAction', {
				textDocument: { uri: app.uri },
				range: diagnostic.range,
				context: { diagnostics: [diagnostic] },
			}) as CodeAction[];
			return fixes.filter((fix) => fix.edit?.changes?.[element.uri]);
		};
		assert.equal(edits().length, 2);
		writeFileSync(path(name), '// changed on disk\n' + element.text);
		assert.deepEqual(edits(), []);
	});

	test.for([
		{ specifier: './nested/widget', nested: true },
		{ specifier: './linked', nested: true },
		{ specifier: './linked', nested: false },
	])(
		`stdio ${compilerBackend} locates and edits an unsaved class via $specifier (nested config: $nested)`,
		{ timeout: 30_000 },
		async ({ specifier, nested }, t) => {
			const dir = mkdtempSync(join(tmpdir(), 'litlupe-nested-'));
			t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
			mkdirSync(join(dir, 'nested'));
			writeFileSync(
				join(dir, 'tsconfig.json'),
				'{"files":["app.ts"],"compilerOptions":{"module":"ESNext","moduleResolution":"Bundler"}}',
			);
			if (nested) {
				writeFileSync(join(dir, 'nested/tsconfig.json'), '{}');
			}

			function file(name: string, text: string) {
				const path = join(dir, name);
				writeFileSync(path, text);
				return { uri: pathToFileURL(path).href, languageId: 'typescript', version: 1, text };
			}

			const app = file(
				'app.ts',
				`import "${specifier}"; ` + 'html`<x-widget .numItems=${42}></x-widget>`;',
			);
			const widget = file(
				'nested/widget.ts',
				'export class Widget extends HTMLElement {}\ncustomElements.define("x-widget", Widget);\n',
			);
			if (specifier === './linked') {
				symlinkSync(join(dir, 'nested/widget.ts'), join(dir, 'linked.ts'));
			}
			const { client, open, shutdown, nextDiagnostics } = await openServer(t, dir, compilerBackend);
			const [diagnostic] = await open(app);
			assert.equal(diagnostic.source, 'litlupe(no-unknown-property)');
			// The editor may also request diagnostics from the real path when
			// the owner's program contains only the symlink.
			widget.text += 'html`<x-missing></x-missing>`;';
			assert.deepEqual(
				(await open(widget)).map((d) => d.source),
				['litlupe(no-unknown-tag-name)'],
			);
			const prefix = '// ' + 'unsaved '.repeat(12) + '\n';
			const start = { line: 0, character: 0 };
			const current = TextDocument.create(widget.uri, widget.languageId, 8, prefix + widget.text);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri: widget.uri, version: current.version },
				contentChanges: [{ range: { start, end: start }, text: prefix }],
			});
			const textDocument = { uri: app.uri };

			async function check(
				current: TextDocument,
				name: string,
				version: number | null = current.version,
			) {
				const locations = await client.sendRequest<Location[]>('textDocument/definition', {
					textDocument,
					position: { line: 0, character: app.text.indexOf('x-widget') + 1 },
				});
				assert.equal(locations.length, 1);
				assert.equal(locations[0].uri, current.uri);
				assert.equal(current.getText(locations[0].range), name);

				const fixes = await client.sendRequest<CodeAction[]>('textDocument/codeAction', {
					textDocument,
					range: diagnostic.range,
					context: { diagnostics: [diagnostic] },
				});
				const applied = (title: string) => {
					const fix = fixes.find((action) => action.title === title);
					const changes = fix?.edit?.documentChanges;
					assert.equal(changes?.length, 1, JSON.stringify(fixes));
					const [change] = changes;
					assert.ok('textDocument' in change);
					assert.deepEqual(change.textDocument, { uri: current.uri, version });
					return TextDocument.applyEdits(current, change.edits as TextEdit[]);
				};
				assert.equal(
					applied(`Add getter and setter 'numItems: number' to ${name}`),
					current.getText().replace(
						'{}',
						`{
  #numItems: number | undefined;

  get numItems() {
    return this.#numItems;
  }

  set numItems(value: number | undefined) {
    this.#numItems = value;
  }
}`,
					),
				);
				assert.equal(
					applied(`Document property 'numItems: number' on ${name}`),
					current
						.getText()
						.replace('export class', '/**\n * @prop {Number} numItems\n */\nexport class'),
				);
			}

			await check(current, 'Widget');
			if (specifier === './linked') {
				const second = file('nested/second.ts', widget.text.replaceAll('Widget', 'OtherWidget'));
				const link = join(dir, 'linked.ts');
				const linkedUri = pathToFileURL(link).href;
				const ready = nextDiagnostics(app.uri);
				rmSync(link);
				symlinkSync(join(dir, 'nested/second.ts'), link);
				await client.sendNotification('workspace/didChangeWatchedFiles', {
					changes: [{ uri: linkedUri, type: 2 }],
				});
				await ready;
				await check(
					TextDocument.create(linkedUri, second.languageId, 0, second.text),
					'OtherWidget',
					null,
				);
				const text = prefix + prefix + second.text;
				await open({ ...second, text, version: 9 });
				await check(TextDocument.create(second.uri, second.languageId, 9, text), 'OtherWidget');
			}
			await shutdown();
		},
	);

	test(
		`stdio ${compilerBackend} edits the versioned unsaved Lit class in one action`,
		{ timeout: 30_000 },
		async (t) => {
			const { app, element, dir } = fixture(t, 'standard');
			element.uri = element.uri.replace('/element.ts', '/%65lement.ts');
			element.version = 7;
			element.text = '// unsaved\n' + element.text;
			const { client, open, shutdown, nextDiagnostics } = await openServer(t, dir, compilerBackend);
			await open(element);
			const before = await open(app);
			assert.equal(before.length, 3);
			const request = () =>
				client.sendRequest<CodeAction[]>('textDocument/codeAction', {
					textDocument: { uri: app.uri },
					range: before[2].range,
					context: { diagnostics: [before[2]] },
				});
			const fix = (await request()).at(-1);
			assert.equal(fix?.title, "Add reactive property 'numItems: number' to Widget");
			const [change] = fix.edit!.documentChanges!;
			assert.ok('textDocument' in change);
			assert.deepEqual(change.textDocument, { uri: element.uri, version: 7 });
			assert.equal(fix.edit!.documentChanges!.length, 1);
			assert.equal(change.edits.length, 2);
			apply(element, change.edits as TextEdit[]);
			assert.equal(
				element.text,
				'// unsaved\n' +
					imports.replace('{ customElement', '{ property, customElement') +
					litClass.replace(
						'  //',
						'  @property({ attribute: false })\n  accessor numItems: number | undefined;\n  //',
					),
			);
			const ready = nextDiagnostics(app.uri);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri: element.uri, version: element.version },
				contentChanges: [{ text: element.text }],
			});
			assert.deepEqual((await ready).diagnostics, before.slice(0, 2));
			assert.deepEqual(await request(), []);
			await shutdown();
		},
	);

	test(`${compilerBackend} restores the surviving registration after an incremental removal`, (t) => {
		const { config, app, path, uri } = fixture(t, 'ts');
		const duplicate = {
			uri: uri('duplicate.ts'),
			languageId: 'typescript',
			version: 1,
			text: 'class Duplicate extends HTMLElement {} customElements.define("x-widget", Duplicate);',
		};
		writeFileSync(path('duplicate.ts'), duplicate.text);
		const engine = new AnalysisEngine(config, () => {}, compilerBackend);
		t.onTestFinished(() => engine.dispose());
		const params = {
			textDocument: { uri: app.uri },
			range: { start: { line: 3, character: 16 }, end: { line: 3, character: 16 } },
			context: { diagnostics: [] },
		};
		const fixes = () =>
			(analyze(engine, [app, duplicate], 'codeAction', params) as CodeAction[]).map((a) => a.title);
		const title = "Document attribute 'item-id: string' on Widget";
		const original = duplicate.text;
		assert.deepEqual(fixes(), [
			"Change attribute to 'data-item-id'",
			"Change attribute to 'itemid'",
		]);
		duplicate.text = '';
		duplicate.version++;
		assert.deepEqual(fixes(), [
			"Change attribute to 'data-item-id'",
			"Change attribute to 'itemid'",
			title,
		]);
		duplicate.text = original;
		duplicate.version++;
		assert.deepEqual(fixes(), [
			"Change attribute to 'data-item-id'",
			"Change attribute to 'itemid'",
		]);
	});
}
