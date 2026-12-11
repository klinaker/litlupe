import type { CompilerNode, LitCompilerOperation } from '../compiler-interface.js';
import type { Range } from '../types/range.js';

import { intersects } from './range-util.js';

export function findParent(
	node: CompilerNode | undefined,
	test: (node: CompilerNode) => boolean,
	operation: LitCompilerOperation,
): CompilerNode | undefined {
	while (node != null) {
		if (test(node)) {
			return node;
		}
		node = operation.parent(node);
	}
	return undefined;
}

export function findChild(
	node: CompilerNode | undefined,
	test: (node: CompilerNode) => boolean,
	operation: LitCompilerOperation,
): CompilerNode | undefined {
	if (node == null) {
		return undefined;
	}
	if (test(node)) {
		return node;
	}
	for (const child of operation.children(node)) {
		const result = findChild(child, test, operation);
		if (result != null) {
			return result;
		}
	}
	return undefined;
}

export function getNodeAtPosition(
	node: CompilerNode,
	position: number | Range,
	operation: LitCompilerOperation,
): CompilerNode | undefined {
	if (!intersects(position, { start: operation.fullStart(node), end: operation.end(node) })) {
		return undefined;
	}
	const visit = (child: CompilerNode) => getNodeAtPosition(child, position, operation);
	if (operation.forEachChild != null) {
		return operation.forEachChild(node, visit) || node;
	}
	for (const child of operation.children(node)) {
		const result = visit(child);
		if (result != null) {
			return result;
		}
	}
	return node;
}

export function nodeIntersects(
	a: CompilerNode,
	b: CompilerNode,
	operation: LitCompilerOperation,
): boolean {
	return intersects(operation.location(a), operation.location(b));
}

export function getNodeIdentifier(
	node: CompilerNode,
	operation: LitCompilerOperation,
): CompilerNode | undefined {
	if (operation.is(node, 'Identifier')) {
		return node;
	}
	const candidate = operation.is(node, 'CallExpression')
		? operation.node(node, 'expression')
		: [
					'ClassLike',
					'InterfaceDeclaration',
					'VariableDeclaration',
					'MethodDeclaration',
					'PropertyDeclaration',
					'FunctionDeclaration',
			  ].some((kind) => operation.is(node, kind))
			? operation.node(node, 'name')
			: undefined;
	return candidate != null && operation.is(candidate, 'Identifier') ? candidate : undefined;
}
