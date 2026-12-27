import { findNodeAtLocation } from '@litlupe/web-component-analyzer';
import { execFileSync } from 'child_process';
import { dirname, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { describe, expect, test } from 'vitest';

import type {
	CompilerNode,
	CompilerType,
	LitCompilerOperation,
} from '../lib/analyze/compiler-interface.js';

import { DefaultLitLupeContext } from '../lib/analyze/default-litlupe-context.js';
import { LitLupe } from '../lib/analyze/litlupe.js';
import {
	typescript71GuardAliases,
	typescript71KindAliases,
	typescript71UnavailableKinds,
} from '../lib/analyze/typescript71-compiler.js';
import { compilerFixtureText, create71Fixture } from './helpers/compiler-fixture.js';
import { getCurrentTsModule } from './helpers/ts-test.js';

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

const here = dirname(fileURLToPath(import.meta.url));

function walk(op: LitCompilerOperation, node: CompilerNode): CompilerNode[] {
	return [node, ...op.children(node).flatMap((child) => walk(op, child))];
}

function named(op: LitCompilerOperation, name: string): CompilerType {
	const node = walk(op, op.sourceFile('/fixture.ts')!).find(
		(node) => op.is(node, 'VariableDeclaration') && op.text(op.node(node, 'name')!) === name,
	)!;
	return op.typeAt(node);
}

describe.skipIf(process.env.COMPILER_BACKEND === 'typescript6')('TypeScript 7.1 backend', () => {
	test('[ts7.1] Syntax dispatch covers every inventoried guard and named kind', () => {
		const fixture = create71Fixture(`
/** Description {@link String}.
 * @property {string} value docs
 */
export const __escaped = 'text';
export default class Example<T extends string = string> {
	private readonly value?: T;
	protected static count = 1;
	get name() { return 'name'; }
	set name(value: string) {}
	method(a?: string) { return a; }
}
interface ExampleInterface { value?: string; method(): void }
const cast = <string>'x'; const asserted = 'x' as string;
const callback = (value: number) => value;
const templated = tag\`hello \${__escaped}!\`;
import('./other');
`);
		fixture.compiler.withOperation((op) => {
			const file = op.sourceFile('/fixture.ts')!;
			const nodes = walk(op, file);
			const kinds = new Set(nodes.map((node) => op.kind(node)));
			for (const kind of kinds) {
				expect(
					nodes.some((node) => op.is(node, kind)),
					kind,
				).toBe(true);
			}
			for (const name of [
				...Object.keys(typescript71KindAliases),
				...Object.keys(typescript71GuardAliases),
				'ArrayLiteralExpression',
				'ArrowFunction',
				'AsExpression',
				'BinaryExpression',
				'CallExpression',
				'CallLikeExpression',
				'ClassDeclaration',
				'ComputedPropertyName',
				'ConstructSignatureDeclaration',
				'ConstructorDeclaration',
				'EnumMember',
				'ExportDeclaration',
				'ExpressionStatement',
				'FunctionDeclaration',
				'FunctionExpression',
				'Identifier',
				'ImportDeclaration',
				'InterfaceDeclaration',
				'IntersectionTypeNode',
				'JSDoc',
				'LiteralTypeNode',
				'MethodDeclaration',
				'ModuleBlock',
				'ModuleDeclaration',
				'NamedImports',
				'NewExpression',
				'NoSubstitutionTemplateLiteral',
				'NumericLiteral',
				'ObjectLiteralExpression',
				'ParenthesizedExpression',
				'PrefixUnaryExpression',
				'PrivateIdentifier',
				'PropertyAccessExpression',
				'PropertyAssignment',
				'PropertyDeclaration',
				'ReturnStatement',
				'SourceFile',
				'SpreadElement',
				'StringLiteral',
				'TaggedTemplateExpression',
				'TemplateExpression',
				'TemplateSpan',
				'TypeAliasDeclaration',
				'TypeLiteralNode',
				'TypeReferenceNode',
				'VariableDeclaration',
			]) {
				expect(() => nodes.forEach((node) => op.is(node, name)), name).not.toThrow();
			}
			expect(() => op.is(file, 'Typo')).toThrow('Unsupported compiler syntax name: Typo');
			const classNode = nodes.find((node) => op.is(node, 'ClassDeclaration'))!;
			expect(op.is(classNode, 'ClassLike')).toBe(true);
			expect(op.modifiers(classNode)).toEqual(['Export', 'Default']);
			const property = nodes.find((node) => op.is(node, 'PropertyDeclaration'))!;
			expect(op.modifiers(property)).toEqual(['Private', 'Readonly']);
			expect(op.text(op.node(property, 'questionToken')!)).toBe('?');
			const identifier = nodes.find(
				(node) => op.is(node, 'Identifier') && op.text(node) === '__escaped',
			)!;
			expect(op.value(identifier, 'escapedText')).toBe('___escaped');
			const declaration = nodes.find((node) => op.is(node, 'VariableDeclaration'))!;
			expect(op.modifiers(declaration)).toEqual(['Export']);
			const statement = op.children(file)[0];
			const docs = op.nodes(statement, 'jsDoc');
			expect(docs).toHaveLength(1);
			expect(op.value(docs[0], 'comment')?.toString()).toContain('Description');
			expect(op.text(docs[0])).toContain('{@link String}');
			expect(op.nodes(docs[0], 'tags')).toHaveLength(1);
			expect(op.jsDocTags(statement)).toHaveLength(1);
			expect(op.leadingComments(op.fileInfo(file).text, 0)).toHaveLength(1);
			const imported = nodes.find((node) => op.is(node, 'CallExpression'))!;
			expect(op.is(op.node(imported, 'expression')!, 'ImportKeyword')).toBe(true);
		});
	});

	test('[ts7.1] Native traversal agrees with the shared traversal', () => {
		const fixture = create71Fixture(`
/** Docs {@link String}.
 * @element my-element
 * @param {string} value docs
 */
export class Example extends Array<string> { method(a?: string) { return [a, ...this]; } }
declare global { interface HTMLElementTagNameMap { 'my-element': Example } }
class Outer { inner = class Nested {}; }
customElements.define('my-element', Example);
import './data.json' with { type: 'json' };
;
`);
		let closedOp!: LitCompilerOperation;
		let closedFile!: CompilerNode;
		fixture.compiler.withOperation((op) => {
			closedOp = op;
			const file = op.sourceFile('/fixture.ts')!;
			closedFile = file;
			const nodes = walk(op, file);
			for (const node of nodes) {
				const visited: CompilerNode[] = [];
				op.forEachChild!(node, (child) => {
					visited.push(child);
				});
				// Handles are structurally identical, so compare them by identity.
				const children = op.children(node);
				expect(visited).toHaveLength(children.length);
				expect(visited.every((child, index) => child === children[index])).toBe(true);
				for (const candidate of [node, ...op.nodes(node, 'jsDoc')]) {
					const location = op.location(candidate);
					expect(op.nodeAt(location)).toBe(findNodeAtLocation(location, op));
				}
			}
			expect(op.nodeAt({ fileName: '/fixture.ts', start: 1, end: 2 })).toBeUndefined();
			expect(op.nodeAt({ fileName: '/missing.ts', start: 0, end: 1 })).toBeUndefined();
			const second = op.children(file)[1];
			expect(op.forEachChild!(file, (child) => (child === second ? child : undefined))).toBe(
				second,
			);

			const kinds = ['ClassDeclaration', 'InterfaceDeclaration', 'CallExpression'];
			const matching = nodes.filter((node) => kinds.includes(op.kind(node)));
			const all: CompilerNode[] = [];
			op.visitNodes!(file, kinds, (node) => {
				all.push(node);
				return false;
			});
			expect(all).toHaveLength(4);
			expect(all.every((node, index) => node === matching[index])).toBe(true);
			const aliases: CompilerNode[] = [];
			op.visitNodes!(file, ['AssertClause', 'ImportAttributes'], (node) => {
				aliases.push(node);
				return false;
			});
			expect(aliases).toHaveLength(1);
			expect(op.kind(aliases[0])).toBe('ImportAttributes');
			let modules = 0;
			op.visitNodes!(file, ['ModuleDeclaration', 'InterfaceDeclaration'], (node) => {
				expect(op.kind(node)).toBe('ModuleDeclaration');
				modules++;
				return true;
			});
			expect(modules).toBe(1);
			expect(() => op.visitNodes!(file, ['Typo'], () => false)).toThrow(
				'Unsupported compiler syntax name in Typo',
			);
		});
		expect(() => closedOp.visitNodes!(closedFile, ['Typo'], () => false)).toThrow(
			'Compiler operation has ended',
		);
	});

	test('[ts7.1] Overlay updates invalidate live handles and become visible next operation', () => {
		const fixture = create71Fixture("export const value: string = 'old';");
		let stale!: CompilerType;
		fixture.compiler.withOperation((op) => {
			stale = named(op, 'value');
			expect(op.typeText(stale)).toBe('string');
			fixture.update('export const value: number = 42;');
			expect(() => op.typeText(stale)).toThrow('Compiler Snapshot has expired');
		});
		fixture.compiler.withOperation((op) => {
			expect(op.typeText(named(op, 'value'))).toBe('number');
			expect(op.fileInfo(op.sourceFile('/fixture.ts')!).text).toContain('42');
			expect(() => op.typeText(stale)).toThrow('Compiler handle belongs to another operation');
		});
		expect(fixture.snapshot.isDisposed()).toBe(false);
	});

	test('[ts7.1] Indexed access requires a primitive constraint to be primitive', () => {
		const fixture = create71Fixture(`
function readObject<T extends { [K in keyof T]: { id: number } }>(items: T, key: keyof T) {
	const item = items[key];
}
function readUnknown<T>(items: T, key: keyof T) {
	const unknownItem = items[key];
}
`);
		fixture.compiler.withOperation((op) => {
			expect(op.isPrimitive(named(op, 'item'))).toBe(false);
			expect(op.isPrimitive(named(op, 'unknownItem'))).toBe(false);
		});
	});

	test('[ts7.1] Native display intentionally retains alias names', () => {
		const fixture = create71Fixture(
			compilerFixtureText + "type ChoiceAlias = 'a' | 'b'; declare const alias: ChoiceAlias;",
		);
		fixture.compiler.withOperation((op) => {
			expect(op.typeText(named(op, 'alias'))).toBe('ChoiceAlias');
			expect(op.typeText(named(op, 'alias'), 'expanded')).toBe('"a" | "b"');
		});
	});

	test('[ts7.1] Unavailable JSDoc generic instantiation remains conservative without becoming any', () => {
		const fixture = create71Fixture('declare const value: number;', [
			['/lib.dom.d.ts', 'interface LibMapped<T> { item: { [P in keyof T]: T[P] } }'],
		]);
		fixture.compiler.withOperation((op) => {
			const target = op.typeFromSpec({
				kind: 'named',
				name: 'LibMapped',
				typeArguments: [{ kind: 'object' }],
			});
			expect(op.typeInfo(target).kind).toBe('unknown');
			expect(op.contains(target, 'any')).toBe(false);
			expect(op.typeText(target)).toBe('LibMapped<object>');
			expect(op.isAssignableTo(named(op, 'value'), target)).toBe(true);
			expect(op.isPrimitive(target)).toBe(true);
			for (const kind of ['null', 'undefined', 'boolean'] as const) {
				expect(op.contains(target, kind)).toBe(false);
			}
			expect(op.matchesPropertyConverter(target, 'Array')).toBe(true);
		});
	});

	test('[ts7.1] Imported Lit sentinel aliases retain declaration identity', () => {
		// The public Lit declarations use distinct unique symbols for these two sentinels.
		const fixture = create71Fixture(
			`
import { nothing as absent, noChange } from './reexport';
declare const alias: typeof absent;
declare const union: string | typeof absent;
declare const unchanged: typeof noChange;
declare const Symbol: { (description: string): symbol };
const nothing = Symbol('user-owned');
`,
			[
				[
					'/lit-html.d.ts',
					'export declare const nothing: unique symbol; export declare const noChange: unique symbol;',
				],
				['/reexport.ts', "export { nothing, noChange } from './lit-html';"],
			],
		);
		fixture.compiler.withOperation((op) => {
			expect(op.containsNothing(named(op, 'alias'))).toBe(true);
			expect(op.containsNothing(named(op, 'union'))).toBe(true);
			expect(op.containsNothing(named(op, 'unchanged'))).toBe(false);
			expect(op.containsNothing(named(op, 'nothing'))).toBe(false);
			expect(op.containsNothing(op.withoutNothing(named(op, 'union')))).toBe(false);
			const file = op.sourceFile('/fixture.ts')!;
			const declaration = op.children(file).find((node) => op.is(node, 'ImportDeclaration'))!;
			const module = op.resolveModule(op.node(declaration, 'moduleSpecifier')!)!;
			expect(op.fileInfo(module).fileName).toBe('/reexport.ts');
			const binding = op.nodes(
				op.node(op.node(declaration, 'importClause')!, 'namedBindings')!,
				'elements',
			)[0];
			const symbol = op.symbolAt(op.node(binding, 'name')!)!;
			expect(op.symbolInfo(symbol).isAlias).toBe(true);
			const original = op.aliasedSymbol(symbol);
			expect(op.symbolInfo(original).name).toBe('nothing');
			expect(op.location(op.declarations(original)[0]).fileName).toBe('/lit-html.d.ts');
			const moduleSymbol = op.symbolAt(module)!;
			expect(
				op
					.exports(moduleSymbol)
					.map((symbol) => op.symbolInfo(symbol).name)
					.sort(),
			).toEqual(['noChange', 'nothing']);
		});
	});

	test('[ts7.1] Declaration modifiers, decorators and syntax ranges stay local', () => {
		const fixture = create71Fixture(`
declare function decorate(...args: any[]): any;
@decorate
export class Example {
	@decorate accessor value = 'text';
	protected static count = 1;
}
export const {first: renamed} = {first: 1};
`);
		fixture.compiler.withOperation((op) => {
			const nodes = walk(op, op.sourceFile('/fixture.ts')!);
			const cls = nodes.find((node) => op.is(node, 'ClassDeclaration'))!;
			expect(op.decorators(cls)).toHaveLength(1);
			const member = nodes.find((node) => op.is(node, 'PropertyDeclaration'))!;
			expect(op.decorators(member)).toHaveLength(1);
			const count = nodes.find(
				(node) => op.is(node, 'PropertyDeclaration') && op.text(op.node(node, 'name')!) === 'count',
			)!;
			expect(op.modifiers(count)).toEqual(['Protected', 'Static']);
			const binding = nodes.find((node) => op.is(node, 'BindingElement'))!;
			expect(op.modifiers(binding)).toEqual(['Export']);
			expect(op.start(cls, true)).toBe(op.start(cls));
			expect(op.fullStart(cls)).toBeLessThanOrEqual(op.start(cls));
			expect(op.end(cls)).toBe(op.location(cls).end);
			expect(op.fileInfo(op.file(cls)).fileName).toBe('/fixture.ts');
			expect(op.parent(op.file(cls))).toBe(undefined);
		});
	});

	test('[ts7.1] Bounded specs do not eagerly serialize recursive compiler types', () => {
		const fixture = create71Fixture(
			`interface Recursive { next: Recursive; name: string } declare const recursive: Recursive;`,
		);
		fixture.compiler.withOperation((op) => {
			const type = named(op, 'recursive');
			fixture.api.resetTimingInfo();
			expect(op.contains(type, 'undefined')).toBe(false);
			expect(fixture.api.getTimingInfo().totals.requestCount).toBeLessThanOrEqual(2);
			expect(op.isAssignableTo(op.typeFromSpec({ kind: 'literal', value: 'x' }), type)).toBe(false);
		});
	});

	test('[ts7.1] TS 6 package and plugin consumers never load the optional backend', () => {
		const litLupeEntry = pathToFileURL(resolve(here, '../../lib/index.js')).href;
		const tsPluginEntry = resolve(here, '../../../ts-plugin');
		const script = `
import Module, { createRequire, registerHooks } from 'node:module';
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier.startsWith('typescript-7.1')) throw new Error('Unexpected 7.1 import: ' + specifier);
		return nextResolve(specifier, context);
	}
});
const load = Module._load;
Module._load = function(id, ...args) {
	if (id.startsWith('typescript-7.1')) throw new Error('Unexpected 7.1 load: ' + id);
	return load.call(this, id, ...args);
};
await import(${JSON.stringify(litLupeEntry)});
createRequire(import.meta.url)(${JSON.stringify(tsPluginEntry)});
`;
		expect(() =>
			execFileSync(process.execPath, ['--input-type=module', '-e', script]),
		).not.toThrow();
	});

	test('[ts7.1] Complete TS 6 kind vocabulary has explicit dispatch or a declared unavailable shape', () => {
		const fixture = create71Fixture(compilerFixtureText);
		fixture.compiler.withOperation((op) => {
			const file = op.sourceFile('/fixture.ts')!;
			for (const name of Object.keys(getCurrentTsModule().SyntaxKind).filter(
				(key) => !/^\d|^(First|Last|Count)/.test(key),
			)) {
				if (typescript71UnavailableKinds.includes(name)) {
					expect(() => op.is(file, name)).toThrow(`TypeScript 7.1 has no ${name} syntax`);
				} else {
					expect(() => op.is(file, name), name).not.toThrow();
				}
			}
		});
	});

	test('[ts7.1] Document features use the supplied operation without a native Program', () => {
		const text =
			'declare class HTMLElement {} class PlainElement extends HTMLElement { value: "a" | "b" = "a"; } customElements.define("x-plain", PlainElement); html`<x-plain .value=${"a"}></x-plain>`;';
		const fixture = create71Fixture(text);
		const context = new DefaultLitLupeContext({
			compiler: fixture.compiler,
			getProgram: () => {
				throw new Error('Unexpected native Program access');
			},
		});
		const analyzer = new LitLupe(context);
		const position = text.indexOf('<x-plain') + 4;
		expect(() =>
			assertPlain(analyzer.getCompletionsAtPosition('/fixture.ts', position)),
		).not.toThrow();
		const definition = analyzer.getDefinitionAtPosition('/fixture.ts', position)!;
		expect(text.slice(definition.targets[0].range.start, definition.targets[0].range.end)).toBe(
			'PlainElement',
		);
		expect(() =>
			assertPlain(analyzer.getQuickInfoAtPosition('/fixture.ts', position)),
		).not.toThrow();
		expect(() =>
			assertPlain(analyzer.getRenameLocationsAtPosition('/fixture.ts', position)),
		).not.toThrow();
		fixture.update(text.replace('value:', 'other:'));
		expect(() =>
			assertPlain(analyzer.getCompletionsAtPosition('/fixture.ts', position)),
		).not.toThrow();
	});
});
