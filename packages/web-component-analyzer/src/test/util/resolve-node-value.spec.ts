import { expect, test } from 'vitest';

import type { CompilerNode } from '../../analyze/compiler-interface.js';

import { findChildren } from '../../analyze/util/ast-util.js';
import { resolveLocation } from '../../analyze/util/compiler-util.js';
import { resolveNodeValue } from '../../analyze/util/resolve-node-value.js';
import { analyzeTextWithCurrentTsModule as analyzeText } from '../helpers/analyze-text-with-current-ts-module.js';

test('resolveNodeValue util returns correct values', () => {
	const {
		analyzedSourceFiles: [sourceFile],
		operation,
	} = analyzeText(`
const a = [1,2,3, -1, -2, -3];
const b = -1;
const c = +1;
const d = "hello";
const e = true;
const f = {foo: "foo", bar: true};
const g = a;
	`);

	const expectedResults: Record<string, unknown> = {
		a: [1, 2, 3, -1, -2, -3],
		b: -1,
		c: 1,
		d: 'hello',
		e: true,
		f: { foo: 'foo', bar: true },
		g: [1, 2, 3, -1, -2, -3],
	};

	findChildren(
		resolveLocation(sourceFile, operation),
		(node) => operation.is(node, 'VariableDeclaration'),
		(node) => {
			const initializer = operation.node(node, 'initializer');
			const name = operation.node(node, 'name')!;
			const actualValue = resolveNodeValue(initializer, { compiler: operation })?.value;
			const expectedResult = expectedResults[operation.text(name)];
			expect(actualValue, `Resolved value for '${operation.text(name)}' is invalid`).toEqual(
				expectedResult,
			);
		},
		operation,
	);
});

test('resolveNodeValue resolves type literals', () => {
	const {
		analyzedSourceFiles: [sourceFile],
		operation,
	} = analyzeText(`
type StringLiteral = "popsicles";
type AliasedLiteral = StringLiteral;
	`);

	findChildren(
		resolveLocation(sourceFile, operation),
		(node) => operation.is(node, 'TypeAliasDeclaration'),
		(node) => {
			const type = operation.node(node, 'type');
			const name = operation.node(node, 'name')!;
			const actualValue = resolveNodeValue(type, { compiler: operation })?.value;
			expect(actualValue, `Resolved value for '${operation.text(name)}' is invalid`).toBe(
				'popsicles',
			);
		},
		operation,
	);
});

test('resolveNodeValue resolves class properties', () => {
	const {
		analyzedSourceFiles: [sourceFile],
		operation,
	} = analyzeText(`
class FooClass {
	static readonly FOO_BAR = "foo-bar";
	readonly barBaz = "bar-baz";
	fooBaz = "foo-baz";
}
	`);

	const assertPropertyNodeValue = (node: CompilerNode, expectedValue: string) => {
		const propertyNodeValue = resolveNodeValue(node, { compiler: operation })?.value;
		expect(
			propertyNodeValue,
			`Resolved value for '${operation.text(operation.node(node, 'name')!)}' is invalid`,
		).toBe(expectedValue);
	};

	findChildren(
		resolveLocation(sourceFile, operation),
		(node) => operation.is(node, 'ClassDeclaration'),
		(node) => {
			const members = operation.nodes(node, 'members');
			assertPropertyNodeValue(members[0], 'foo-bar');
			assertPropertyNodeValue(members[1], 'bar-baz');
			assertPropertyNodeValue(members[2], 'foo-baz');
		},
		operation,
	);
});
