import type { TestContext } from 'vitest';
import type { CodeAction, Diagnostic, TextEdit } from 'vscode-languageserver/node';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';

import type { DocumentSnapshot } from '../lib/worker-protocol.js';

import { AnalysisEngine } from '../lib/analysis-engine.js';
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
					engine.run(op, params, docs, { strict: true }, () => false);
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
for (const compilerBackend of ['typescript6', 'automatic'] as const) {
	test(
		`stdio ${compilerBackend} edits the versioned unsaved Lit class in one action`,
		{ timeout: 30_000 },
		async (t) => {
			const { app, element, dir } = fixture(t, 'standard');
			element.uri = element.uri.replace('/element.ts', '/%65lement.ts');
			element.version = 7;
			element.text = '// unsaved\n' + element.text;
			const stdio = startStdioClient();
			t.onTestFinished(() => stdio.dispose());
			const { client } = stdio;
			await client.sendRequest('initialize', {
				processId: null,
				rootUri: pathToFileURL(dir).href,
				capabilities: { workspace: { workspaceEdit: { documentChanges: true } } },
				initializationOptions: { compilerBackend, strict: true },
			});
			await client.sendNotification('initialized', {});
			const open = async (document: DocumentSnapshot) => {
				const ready = stdio.nextDiagnostics(document.uri);
				await client.sendNotification('textDocument/didOpen', { textDocument: document });
				return (await ready).diagnostics;
			};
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
			const ready = stdio.nextDiagnostics(app.uri);
			await client.sendNotification('textDocument/didChange', {
				textDocument: { uri: element.uri, version: element.version },
				contentChanges: [{ text: element.text }],
			});
			assert.deepEqual((await ready).diagnostics, before.slice(0, 2));
			assert.deepEqual(await request(), []);
			await stdio.shutdown();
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
			(
				engine.run(
					'codeAction',
					params,
					[app, duplicate],
					{ strict: true },
					() => false,
				) as CodeAction[]
			).map((a) => a.title);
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
