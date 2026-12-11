import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { expect, onTestFinished } from 'vitest';

import type { CompilerLocation, CompilerOperation } from '../analyze/compiler-interface.js';

import { analyzeText } from '../analyze/analyze-text.js';
import {
	TypeScript6CompilerOperation,
	createTypeScript6TextOperation,
} from '../analyze/typescript6-compiler.js';
import { resolveLocation } from '../analyze/util/compiler-util.js';
import { cacheDeclaration, restoreDeclaration } from '../analyze/util/component-cache.js';
import { getCurrentTsModule, tsTest } from './helpers/ts-test.js';

const input = {
	fileName: 'component.ts',
	text: '/** @element x-value */ class Value { value: string; fire() { new CustomEvent("change"); } }',
};

tsTest('Component metadata and delayed types survive their discovery operation', () => {
	const first = createTypeScript6TextOperation(input, getCurrentTsModule());
	const result = analyzeText(input, first).results[0];
	const declaration = result.componentDefinitions[0].declaration!;
	const member = declaration.members.find((m) => m.propName === 'value')!;
	const handle = first.sourceFile(input.fileName)!;
	const cached = cacheDeclaration(declaration)!;
	first.close();
	expect(() => first.text(handle)).toThrow('Compiler operation has ended');
	const next = createTypeScript6TextOperation(input, getCurrentTsModule());
	onTestFinished(() => next.close());
	expect(next.typeText(member.type!(next))).toBe('string');
	expect(next.location(resolveLocation(member.node, next)!)).toEqual(member.node);
	const visit = (value: unknown, seen = new Set<unknown>()) => {
		if (value == null || typeof value !== 'object' || seen.has(value)) {
			return;
		}
		seen.add(value);
		expect('compilerHandle' in value).toBe(false);
		for (const child of value instanceof Set ? value : Object.values(value)) {
			visit(child, seen);
		}
	};
	visit(result);
	const assertPlain = (value: unknown): void => {
		expect(typeof value).not.toBe('function');
		if (value != null && typeof value === 'object') {
			expect('compilerHandle' in value).toBe(false);
			for (const child of Object.values(value)) {
				assertPlain(child);
			}
		}
	};
	assertPlain(cached);
	const restored = restoreDeclaration(cached);
	expect(next.typeText(restored.members.find((m) => m.propName === 'value')!.type!(next))).toBe(
		'string',
	);
});

tsTest("Delayed type getters use the current operation's declaration", () => {
	const first = createTypeScript6TextOperation(input, getCurrentTsModule());
	const member = analyzeText(input, first).results[0].componentDefinitions[0].declaration!
		.members[0];
	first.close();
	const next = createTypeScript6TextOperation(
		{ ...input, text: input.text.replace('string', 'number') },
		getCurrentTsModule(),
	);
	onTestFinished(() => next.close());
	expect(next.typeText(member.type!(next))).toBe('number');
});

tsTest('Standalone discovery uses only the compiler operation contract', () => {
	const operation = createTypeScript6TextOperation(input, getCurrentTsModule());
	onTestFinished(() => operation.close());
	// Hide the adapter's native bridges so discovery cannot accidentally use them.
	const contract = new Proxy(operation, {
		get(target, key) {
			if (/^(native|import)/.test(String(key))) {
				throw new Error(`Native bridge used: ${String(key)}`);
			}
			const value = Reflect.get(target, key);
			return typeof value === 'function' ? value.bind(target) : value;
		},
	}) as CompilerOperation;
	const result = analyzeText(input, contract).results[0];
	expect(result.componentDefinitions[0].tagName).toBe('x-value');
	const location: CompilerLocation = result.componentDefinitions[0].declaration!.node;
	expect(location.fileName).toBe(input.fileName);
});

tsTest('Definition traversal preserves nested definitions and continue requests', () => {
	const nestedInput = {
		fileName: 'nested.ts',
		text: `
			/** @element x-outer */
			class Outer {
				register() { customElements.define("x-inner", class Inner {}); }
			}
			namespace Nested {
				@customElement("x-decorated") class Decorated {}
			}
		`,
	};
	const operation = createTypeScript6TextOperation(nestedInput, getCurrentTsModule());
	onTestFinished(() => operation.close());
	const result = analyzeText(nestedInput, operation).results[0];
	expect(result.componentDefinitions.map((definition) => definition.tagName).sort()).toEqual([
		'x-decorated',
		'x-inner',
		'x-outer',
	]);
});

tsTest('Custom definition flavors can visit unrestricted syntax kinds', () => {
	const customInput = { fileName: 'custom.ts', text: 'const tag = "x-custom";' };
	const operation = createTypeScript6TextOperation(customInput, getCurrentTsModule());
	onTestFinished(() => operation.close());
	const result = analyzeText(customInput, operation, {
		flavors: [
			{
				discoverDefinitions(node, { compiler, emitContinue }) {
					if (compiler.is(node, 'SourceFile')) {
						emitContinue?.();
						return [{ tagName: 'x-file' }];
					}
					if (compiler.is(node, 'StringLiteral')) {
						return [{ tagName: compiler.text(node).slice(1, -1) }];
					}
					return undefined;
				},
			},
		],
	}).results[0];
	expect(result.componentDefinitions.map((definition) => definition.tagName)).toEqual([
		'x-file',
		'x-custom',
	]);
});

tsTest('TypeScript6CompilerOperation.resolveModule matches symlinked modules via realpath', () => {
	const ts = getCurrentTsModule();
	const dir = mkdtempSync(join(tmpdir(), 'wca-resolve-symlink-'));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

	const realStoreDir = join(dir, 'store', 'my-pkg');
	const linkedPkgDir = join(dir, 'node_modules', 'my-pkg');
	mkdirSync(realStoreDir, { recursive: true });
	mkdirSync(join(dir, 'node_modules'), { recursive: true });

	const realEntry = join(realStoreDir, 'index.ts');
	writeFileSync(realEntry, 'export class SymlinkedElement extends HTMLElement {}\n');
	symlinkSync(realStoreDir, linkedPkgDir, 'dir');

	const entryFile = join(dir, 'entry.ts');
	writeFileSync(entryFile, "import 'my-pkg';\n");

	const linkedEntry = join(linkedPkgDir, 'index.ts');
	const options = {
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		noLib: true,
		noResolve: true,
	};
	// Program stores the symlinked path while default compilerHost resolution returns realpath (or vice versa).
	const host = ts.createCompilerHost(options);
	host.realpath = undefined;
	const program = ts.createProgram([entryFile, linkedEntry], options, host);
	const realPath = realpathSync(realEntry);
	expect(program.getSourceFile(linkedEntry)).toBeDefined();
	expect(program.getSourceFile(realPath)).toBeUndefined();

	const operation = new TypeScript6CompilerOperation(ts, program);
	onTestFinished(() => operation.close());

	const entryNode = operation.sourceFile(entryFile)!;
	let specifier: ReturnType<typeof operation.node> | undefined;
	operation.visitNodes(entryNode, ['ImportDeclaration'], (node) => {
		specifier = operation.node(node, 'moduleSpecifier');
		return true;
	});
	expect(specifier).toBeDefined();

	const resolved = operation.resolveModule(specifier!);
	expect(resolved).toBeDefined();
	expect(operation.fileInfo(resolved!).fileName).toBe(linkedEntry);
});
