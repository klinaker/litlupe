import { analyzeSourceFile } from '@litlupe/web-component-analyzer';
import { getTypescriptModule } from 'ts-simple-type';
import { expect } from 'vitest';

import type {
	LitCompilerOperation,
	CompilerType,
	CompilerNode,
} from '../lib/analyze/compiler-interface.js';

import { DefaultLitLupeContext } from '../lib/analyze/default-litlupe-context.js';
import { TypeScript6Compiler } from '../lib/analyze/typescript6-compiler.js';
import { compilerFixtureText, create71Fixture } from './helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from './helpers/ts-test.js';

function fixture(text = compilerFixtureText, files: readonly (readonly [string, string])[] = []) {
	const ts = getCurrentTsModule();
	const file = ts.createSourceFile('/fixture.ts', text, ts.ScriptTarget.Latest, true);
	const options = { strict: true, noLib: true };
	const host = ts.createCompilerHost(options);
	const sources = new Map(
		[
			file,
			...files.map(([name, text]) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)),
		].map((file) => [file.fileName, file]),
	);
	host.getSourceFile = (name) => sources.get(name);
	host.fileExists = (name) => sources.has(name);
	host.readFile = (name) => sources.get(name)?.text;
	const program = ts.createProgram([...sources.keys()], options, host);
	const backend =
		getCurrentCompilerBackend() === 'typescript71'
			? create71Fixture(text, files)
			: {
					compiler: new TypeScript6Compiler(ts, () => program),
					createCompiler: (onCapture: () => void) =>
						new TypeScript6Compiler(ts, () => {
							onCapture();
							return program;
						}),
				};
	return { ...backend, ts, program, file };
}

function named(
	operation: LitCompilerOperation,
	name: string,
	options?: { relaxed?: boolean },
): CompilerType {
	const find = (node: CompilerNode): CompilerType | undefined => {
		if (operation.is(node, 'VariableDeclaration')) {
			const identifier = operation.node(node, 'name');
			if (identifier != null && operation.text(identifier) === name) {
				return operation.typeAt(node, options);
			}
		}
		for (const child of operation.children(node)) {
			const result = find(child);
			if (result != null) {
				return result;
			}
		}
		return undefined;
	};
	const result = find(operation.sourceFile('/fixture.ts')!);
	if (result == null) {
		throw new Error(`Missing fixture declaration: ${name}`);
	}
	return result;
}

tsTest('Compiler compares binding values with native types and plain HTML types', () => {
	fixture().compiler.withOperation((op) => {
		const text = named(op, 'text'),
			count = named(op, 'count');
		expect(op.isAssignableTo(text, text)).toBe(true);
		expect(op.isAssignableTo(count, text)).toBe(false);
		expect(op.isAssignableTo(text, op.typeFromSpec({ kind: 'string' }))).toBe(true);
		expect(op.isAssignableTo(count, op.typeFromSpec({ kind: 'string' }))).toBe(false);
		expect(
			op.isAssignableTo(op.typeFromSpec({ kind: 'literal', value: 'a' }), named(op, 'choices')),
		).toBe(true);
	});
});

tsTest('Compiler preserves JavaScript relaxation and Lit comparison extensions', () => {
	fixture().compiler.withOperation((op) => {
		const text = named(op, 'text'),
			nullable = named(op, 'nullable');
		expect(op.isAssignableTo(nullable, text)).toBe(false);
		expect(op.isAssignableTo(nullable, text, { javascript: true })).toBe(true);
		expect(
			op.isAssignableTo(named(op, 'count'), text, {
				compare: (target, value) =>
					op.contains(target, 'string') && op.contains(value, 'number') ? true : undefined,
			}),
		).toBe(true);
	});
});

tsTest('Compiler asks nullability and string-like questions through aliases and unions', () => {
	fixture().compiler.withOperation((op) => {
		expect(op.contains(named(op, 'optional'), 'undefined')).toBe(true);
		expect(op.contains(named(op, 'nullable'), 'null')).toBe(true);
		expect(op.contains(named(op, 'text'), 'undefined')).toBe(false);
		expect(op.contains(named(op, 'choices'), 'string')).toBe(false);
		expect(op.matchesPropertyConverter(named(op, 'choices'), 'String')).toBe(true);
		expect(op.matchesPropertyConverter(named(op, 'count'), 'Number')).toBe(true);
		expect(op.matchesPropertyConverter(named(op, 'ordinary'), 'String')).toBe(false);
		expect(op.matchesPropertyConverter(named(op, 'anyValue'), 'Boolean')).toBe(false);
		expect(op.matchesPropertyConverter(named(op, 'anyValue'), 'Boolean', { matchAny: true })).toBe(
			true,
		);
		expect(op.contains(named(op, 'count'), 'string')).toBe(false);
		expect(op.contains(op.withoutUndefined(named(op, 'optional')), 'undefined')).toBe(false);
	});
});

tsTest('Compiler recognizes nothing and retains the existing symbol-union projection', () => {
	fixture().compiler.withOperation((op) => {
		expect(op.containsNothing(named(op, 'nothing'))).toBe(true);
		expect(op.containsNothing(named(op, 'withNothing'))).toBe(true);
		expect(op.containsNothing(named(op, 'noChange'))).toBe(false);
		expect(op.containsNothing(op.withoutNothing(named(op, 'withNothing')))).toBe(false);
		expect(op.isAssignableTo(op.withoutSymbols(named(op, 'withSymbols')), named(op, 'text'))).toBe(
			true,
		);
		expect(op.typeText(op.withoutSymbols(named(op, 'nothing')))).toBe(
			op.typeText(named(op, 'nothing')),
		);
	});
});

tsTest('Compiler recognizes primitive coercion including branded strings', () => {
	fixture().compiler.withOperation((op) => {
		expect(op.isPrimitive(named(op, 'text'))).toBe(true);
		expect(op.isPrimitive(named(op, 'branded'))).toBe(true);
		expect(op.isPrimitive(named(op, 'count'))).toBe(true);
		expect(op.isPrimitive(named(op, 'ordinary'))).toBe(false);
	});
});

tsTest('Compiler preserves nested JavaScript nullability and callback bivariance', () => {
	fixture(
		`
declare const narrow: (x: string) => void;
declare const wide: (x: string | number) => void;
declare const nested: { child: { name: string | undefined; callback: (x: string) => void } };
declare const optionalMember: { child: { name?: string; callback: (x: string) => void } };
declare const required: { child: { name: string; callback: (x: string | number) => void } };
declare const wrong: { child: { name: number; callback: (x: string) => void } };
`,
	).compiler.withOperation((op) => {
		const narrow = named(op, 'narrow'),
			wide = named(op, 'wide');
		expect(op.isAssignableTo(narrow, wide)).toBe(false);
		expect(op.isAssignableTo(narrow, wide, { javascript: true })).toBe(true);
		expect(op.isAssignableTo(wide, narrow, { javascript: true })).toBe(true);
		expect(op.isAssignableTo(named(op, 'nested'), named(op, 'required'))).toBe(false);
		expect(
			op.isAssignableTo(named(op, 'nested'), named(op, 'required'), { javascript: true }),
		).toBe(true);
		expect(
			op.isAssignableTo(named(op, 'optionalMember'), named(op, 'required'), { javascript: true }),
		).toBe(false);
		expect(op.isAssignableTo(named(op, 'wrong'), named(op, 'required'), { javascript: true })).toBe(
			false,
		);
	});
});

tsTest(
	'Compiler relaxes constructor intersection inference without losing primitive checks',
	() => {
		fixture().compiler.withOperation((op) => {
			const relaxed = named(op, 'branded', { relaxed: true });
			expect(op.isAssignableTo(named(op, 'text'), relaxed)).toBe(true);
			expect(op.isAssignableTo(named(op, 'count'), relaxed)).toBe(false);
			expect(op.isPrimitive(relaxed)).toBe(true);
		});
	},
);

tsTest('Compiler applies JSDoc generic library arguments lazily', () => {
	fixture(`declare const text: { item: string }; declare const count: { item: number };`, [
		['/lib.dom.d.ts', 'interface LibBox<T> { item: T }'],
	]).compiler.withOperation((op) => {
		const target = op.typeFromSpec({
			kind: 'named',
			name: 'LibBox',
			typeArguments: [{ kind: 'string' }],
		});
		expect(op.isAssignableTo(named(op, 'text'), target)).toBe(true);
		expect(op.isAssignableTo(named(op, 'count'), target)).toBe(false);
		expect(op.matchesPropertyConverter(target, 'Object')).toBe(true);
	});
});

tsTest('Compiler recognizes both Lit directive generations', () => {
	fixture().compiler.withOperation((op) => {
		expect(op.isDirective(named(op, 'directive1'), 1)).toBe(true);
		expect(op.isDirective(named(op, 'directive2'), 2)).toBe(true);
		expect(op.isDirective(named(op, 'directive2'))).toBe(true);
		expect(op.isDirective(named(op, 'ordinary'))).toBe(false);
	});
});

tsTest(
	'Compiler validates callable and handleEvent bindings including optional alternatives',
	() => {
		fixture().compiler.withOperation((op) => {
			const location = op.sourceFile('/fixture.ts')!;
			for (const name of ['callback', 'listener', 'maybeCallback', 'anyValue', 'unknownValue']) {
				expect(op.isEventListener(named(op, name), location), name).toBe(true);
			}
			for (const name of [
				'optionalListener',
				'badCallback',
				'nestedListener',
				'count',
				'optional',
			]) {
				expect(op.isEventListener(named(op, name), location), name).toBe(false);
			}
		});
	},
);

tsTest('Compiler exposes literal completions as plain values', () => {
	fixture().compiler.withOperation((op) => {
		expect([...op.literalValues(named(op, 'choices'))].sort()).toEqual(['a', 'b']);
		expect(op.literalValues(named(op, 'text'))).toEqual([]);
		expect(op.typeText(named(op, 'choices'), 'expanded')).toBe('"a" | "b"');
		expect(op.typeText(named(op, 'text'), 'native')).toBe('string');
		expect(op.literalValues(op.typeFromSpec({ kind: 'literal', value: true }))).toEqual([]);
	});
});

tsTest('Compiler pins one Program and rejects expired and foreign handles', () => {
	const { compiler, createCompiler } = fixture();
	let calls = 0;
	const counted = createCompiler(() => {
		calls++;
	});
	let stale!: CompilerType;
	let expired!: LitCompilerOperation;
	counted.withOperation((op) => {
		expired = op;
		stale = named(op, 'text');
		expect(calls).toBe(1);
		compiler.withOperation((other) => {
			// Importing the same native type in another operation must not validate the old handle.
			const current = named(other, 'text');
			expect(other.typeText(current)).toBe('string');
			expect(() => other.typeText(stale)).toThrow('Compiler handle belongs to another operation');
			expect(() => other.references(stale, [stale])).toThrow();
			expect(() => other.references(current, [stale])).toThrow();
			expect(() => other.substitute(current, [{ parameter: current, type: stale }])).toThrow();
		});
	});
	expect(() => expired.typeText(stale)).toThrow('Compiler operation has ended');
	expect(() => expired.references(stale, [stale])).toThrow();
	expect(() => expired.substitute(stale, [])).toThrow();
	counted.withOperation((op) => expect(() => op.typeText(stale)).toThrow());
	expect(calls).toBe(2);
});

tsTest(
	'Compiler restores the global SimpleType module on failure and rejects async operations',
	() => {
		const { compiler } = fixture();
		const previous = getTypescriptModule();
		expect(() =>
			compiler.withOperation(() => {
				throw new Error('cancelled');
			}),
		).toThrow('cancelled');
		expect(getTypescriptModule()).toBe(previous);
		expect(() => compiler.withOperation(() => Promise.resolve())).toThrow(
			'Compiler operations must be synchronous',
		);
		expect(getTypescriptModule()).toBe(previous);
	},
);

tsTest('Context accepts a supplied Compiler backend and defaults to a live TS 6 adapter', () => {
	const { compiler, ts, program } = fixture();
	const supplied = new DefaultLitLupeContext({ ts, getProgram: () => program, compiler });
	expect(supplied.compiler).toBe(compiler);
	let calls = 0;
	const context = new DefaultLitLupeContext({
		ts,
		getProgram: () => {
			calls++;
			return program;
		},
	});
	expect(context.compiler).toBe(context.compiler);
	context.compiler.withOperation((op) => expect(op.sourceFile('/fixture.ts')).toBeTruthy());
	context.compiler.withOperation((op) => expect(op.sourceFile('/fixture.ts')).toBeTruthy());
	expect(calls).toBe(2);
});

tsTest('Compiler compares bounded virtual unions, literals and arrays', () => {
	fixture().compiler.withOperation((op) => {
		const spec = (kind: 'string' | 'number') => op.typeFromSpec({ kind });
		const literal = op.typeFromSpec({ kind: 'literal', value: 'a' });
		const union = op.typeFromSpec({
			kind: 'union',
			types: [
				{ kind: 'literal', value: 'a' },
				{ kind: 'literal', value: 'b' },
			],
		});
		expect(op.isAssignableTo(literal, union)).toBe(true);
		expect(op.isAssignableTo(spec('number'), union)).toBe(false);
		expect(op.isAssignableTo(union, spec('string'))).toBe(true);
		expect(op.isAssignableTo(spec('string'), literal)).toBe(false);
		const array = (kind: 'string' | 'number') =>
			op.typeFromSpec({ kind: 'array', element: { kind } });
		expect(op.isAssignableTo(array('string'), array('string'))).toBe(true);
		expect(op.isAssignableTo(array('number'), array('string'))).toBe(false);
		expect(op.matchesPropertyConverter(array('string'), 'Array')).toBe(true);
		const projected = op.withoutUndefined(
			op.typeFromSpec({
				kind: 'union',
				types: [{ kind: 'string' }, { kind: 'undefined' }, { kind: 'null' }],
			}),
		);
		expect(op.contains(projected, 'null')).toBe(true);
		expect(op.contains(projected, 'undefined')).toBe(false);
		expect(
			op.contains(op.withoutUndefined(op.typeFromSpec({ kind: 'undefined' })), 'undefined'),
		).toBe(true);
	});
});

tsTest('Compiler exposes native declarations, symbols, signatures and generic constraints', () => {
	fixture().compiler.withOperation((op) => {
		const file = op.sourceFile('/fixture.ts')!;
		const fn = op.children(file).find((node) => op.is(node, 'FunctionDeclaration'))!;
		const name = op.node(fn, 'name')!;
		const symbol = op.symbolAt(name)!;
		expect(op.symbolInfo(symbol).name).toBe('generic');
		expect(op.declarations(symbol).some((node) => op.text(node) === op.text(fn))).toBe(true);
		const signature = op.signatureAt(fn)!;
		const info = op.signatureInfo(signature);
		expect(info.parameters.length).toBe(1);
		expect(info.typeParameters.length).toBe(1);
		expect(info.hasTypePredicate).toBe(false);
		expect(op.typeInfo(info.returnType).kind).toBe('void');
		expect(op.signatures(op.typeOfSymbol(symbol, name), 'call').length).toBe(1);
		expect(op.signatures(op.typeOfSymbol(symbol, name), 'construct').length).toBe(0);
		const constraint = op.constraint(info.typeParameters[0])!;
		expect(op.isEventListener(constraint, file)).toBe(true);
		const property = op.property(named(op, 'ordinary'), 'value')!;
		expect(op.typeText(op.typeOfSymbol(property, file), 'native')).toBe('string');
		expect(op.properties(named(op, 'ordinary')).length).toBe(1);
		expect(op.literalValues(op.nonNullable(named(op, 'nullable')))).toEqual([]);
		const typeNode = op.node(op.nodes(fn, 'typeParameters')[0], 'constraint')!;
		expect(op.isEventListener(op.typeFromTypeNode(typeNode), file)).toBe(true);
		expect(op.fileInfo(file).text.includes('generic')).toBeTruthy();
		expect(op.sourceFiles().some((node) => op.fileInfo(node).fileName === '/fixture.ts')).toBe(
			true,
		);
	});
});

tsTest('Compiler preserves special primitive and constructor categories', () => {
	fixture().compiler.withOperation((op) => {
		for (const kind of [
			'string',
			'number',
			'boolean',
			'bigint',
			'symbol',
			'null',
			'undefined',
			'void',
			'any',
		] as const) {
			expect(op.isPrimitive(op.typeFromSpec({ kind })), kind).toBe(true);
		}
		for (const kind of ['unknown', 'never'] as const) {
			expect(op.isPrimitive(op.typeFromSpec({ kind })), kind).toBe(false);
		}
		expect(
			op.isAssignableTo(op.typeFromSpec({ kind: 'any' }), op.typeFromSpec({ kind: 'never' })),
		).toBe(false);
		expect(op.contains(named(op, 'nothing'), 'symbol')).toBe(false);
		expect(op.isPrimitive(named(op, 'nothing'))).toBe(true);
		expect(op.matchesPropertyConverter(named(op, 'ordinary'), 'Object')).toBe(true);
		expect(op.matchesPropertyConverter(named(op, 'callback'), 'Object')).toBe(true);
		expect(op.isPrimitive(named(op, 'callback'))).toBe(true);
		expect(
			op.matchesPropertyConverter(
				op.typeFromSpec({ kind: 'array', element: { kind: 'string' } }),
				'Object',
			),
		).toBe(false);
		expect(
			op.matchesPropertyConverter(op.typeFromSpec({ kind: 'literal', value: 'x' }), 'Number'),
		).toBe(false);
	});
});

tsTest('WCA discovery returns plain locations and re-resolves delayed types', () => {
	const compiler = fixture(
		'export interface Value { extra: number; } /** @element x-value */ export class Value { value: string; }',
	).compiler;
	const result = compiler.withOperation((op) =>
		analyzeSourceFile(op.sourceFile('/fixture.ts')!, op, {
			config: { analyzeAllDeclarations: true, analyzeDependencies: true, analyzeDefaultLib: true },
		}),
	);
	expect(result.declarations?.length).toBeTruthy();
	const declaration = result.declarations![0];
	expect(declaration.node.fileName).toBe('/fixture.ts');
	compiler.withOperation((op) => {
		const node = op.nodeAt(declaration.node)!;
		expect(op.is(node, 'ClassDeclaration')).toBe(true);
		expect(op.location(node)).toEqual(declaration.node);
		for (const member of declaration.members) {
			if (member.type != null) {
				expect(typeof op.typeText(member.type(op))).toBe('string');
			}
		}
	});
});

tsTest('Generic substitution preserves native leaves and recursive members', () => {
	fixture(
		compilerFixtureText +
			`
interface Link<T> { value: T; next?: Link<T> }
class Generic<T = string> { selected!: Link<T>; callback!: (item: T) => void; }
declare const good: Link<string>;
declare const bad: Link<number>;
`,
	).compiler.withOperation((op) => {
		const declaration = op
			.nodes(op.sourceFile('/fixture.ts')!, 'statements')
			.find((node) => op.is(node, 'ClassDeclaration'))!;
		const parameter = op.nodes(declaration, 'typeParameters')[0];
		expect(op.kind(op.node(parameter, 'default')!)).toBe('StringKeyword');
		const type = op.typeAt(parameter),
			instance = op.typeAt(declaration);
		const member = op.typeOfSymbol(op.property(instance, 'selected')!, declaration);
		expect(op.references(member, [type])).toBe(true);
		const result = op.substitute(member, [{ parameter: type, type: named(op, 'text') }]);
		expect(result.status).toBe('supported');
		if (result.status !== 'supported') {
			return;
		}
		expect(op.isAssignableTo(named(op, 'good'), result.type)).toBe(true);
		expect(op.isAssignableTo(named(op, 'bad'), result.type)).toBe(false);
		const valueSymbol = op.property(result.type, 'value')!;
		expect(op.typeInfo(op.typeOfSymbol(valueSymbol, declaration)).kind).toBe('string');
		const callback = op.typeOfSymbol(op.property(instance, 'callback')!, declaration);
		const projected = op.substitute(callback, [{ parameter: type, type: named(op, 'text') }]);
		if (projected.status !== 'supported') {
			return expect.fail(projected.reason);
		}
		const signature = op.signatureInfo(op.signatures(projected.type, 'call')[0]);
		expect(op.typeInfo(op.typeOfSymbol(signature.parameters[0], declaration)).kind).toBe('string');
	});
});

for (const application of [
	'{ [K in keyof T]: T[K] }',
	'T extends string ? number : boolean',
	'T["value"]',
	'() => T["value"]',
]) {
	tsTest(`Generic application reports unsupported inference: ${application}`, () => {
		fixture(
			compilerFixtureText +
				`class Generic<T extends {value: unknown}> { selected!: ${application}; }`,
		).compiler.withOperation((op) => {
			const declaration = op
				.nodes(op.sourceFile('/fixture.ts')!, 'statements')
				.find((node) => op.is(node, 'ClassDeclaration'))!;
			const parameter = op.typeAt(op.nodes(declaration, 'typeParameters')[0]);
			const member = op.typeOfSymbol(op.property(op.typeAt(declaration), 'selected')!, declaration);
			if (!application.startsWith('()')) {
				expect(op.genericShape(member)).toBe('unsupported');
			}
			const result = op.substitute(member, [{ parameter, type: named(op, 'ordinary') }]);
			expect(result.status).toBe('unsupported');
			if (result.status === 'unsupported') {
				expect(result.reason).toBeTruthy();
			}
		});
	});
}

tsTest('Generic DirectiveFn projection retains its binding operand', () => {
	fixture(
		`interface Part { marker: string } interface DirectiveFn<T> { (part: Part): void; value?: T } declare const directive: DirectiveFn<string>;`,
	).compiler.withOperation((op) => {
		const directive = named(op, 'directive');
		expect(op.isDirective(directive)).toBe(true);
		const value = op.directiveValue(directive);
		expect(value).toBeTruthy();
		expect(op.typeInfo(value!).kind).toBe('string');
	});
});
