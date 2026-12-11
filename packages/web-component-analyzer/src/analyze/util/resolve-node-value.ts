import type { CompilerOperation, CompilerNode } from '../compiler-interface.js';

import { resolveDeclarations } from './resolve-declarations.js';

export interface Context {
	compiler: CompilerOperation;
	depth?: number;
	strict?: boolean;
}

/**
 * Takes a node and tries to resolve a constant value from it.
 * Returns undefined if no constant value can be resolved.
 * @param node
 * @param context
 */
export function resolveNodeValue(
	node: CompilerNode | undefined,
	context: Context,
): { value: unknown; node: CompilerNode } | undefined {
	if (node == null) {
		return undefined;
	}

	const { compiler } = context;
	const depth = (context.depth || 0) + 1;

	// Always break when depth is larger than 10.
	// This ensures we cannot run into infinite recursion.
	if (depth > 10) {
		return undefined;
	}

	if (compiler.is(node, 'StringLiteralLike')) {
		return { value: String(compiler.value(node, 'text')), node };
	} else if (compiler.is(node, 'NumericLiteral')) {
		return { value: Number(String(compiler.value(node, 'text'))), node };
	} else if (compiler.is(node, 'PrefixUnaryExpression')) {
		const value = resolveNodeValue(compiler.node(node, 'operand')!, { ...context, depth })?.value;
		return {
			value: applyPrefixUnaryOperatorToValue(value, String(compiler.value(node, 'operator'))),
			node,
		};
	} else if (compiler.is(node, 'ObjectLiteralExpression')) {
		const object: Record<string, unknown> = {};

		for (const prop of compiler.nodes(node, 'properties')) {
			if (compiler.is(prop, 'PropertyAssignment')) {
				// Resolve the "key"
				const name =
					resolveNodeValue(compiler.node(prop, 'name')!, { ...context, depth })?.value ||
					compiler.text(compiler.node(prop, 'name')!);

				// Resolve the "value
				const resolvedValue = resolveNodeValue(compiler.node(prop, 'initializer')!, {
					...context,
					depth,
				});
				if (resolvedValue != null && typeof name === 'string') {
					object[name] = resolvedValue.value;
				}
			}
		}

		return {
			value: object,
			node,
		};
	} else if (compiler.kind(node) === 'TrueKeyword') {
		return { value: true, node };
	} else if (compiler.kind(node) === 'FalseKeyword') {
		return { value: false, node };
	} else if (compiler.kind(node) === 'NullKeyword') {
		return { value: null, node };
	} else if (compiler.kind(node) === 'UndefinedKeyword') {
		return { value: undefined, node };
	}

	// Resolve initializers for variable declarations
	if (compiler.is(node, 'VariableDeclaration')) {
		return resolveNodeValue(compiler.node(node, 'initializer')!, { ...context, depth });
	}

	// Resolve value of a property access expression. For example: MyEnum.RED
	else if (compiler.is(node, 'PropertyAccessExpression')) {
		return resolveNodeValue(compiler.node(node, 'name')!, { ...context, depth });
	}

	// Resolve [expression] parts of {[expression]: "value"}
	else if (compiler.is(node, 'ComputedPropertyName')) {
		return resolveNodeValue(compiler.node(node, 'expression')!, { ...context, depth });
	}

	// Resolve initializer value of enum members or class properties.
	else if (compiler.is(node, 'EnumMember') || compiler.is(node, 'PropertyDeclaration')) {
		if (compiler.node(node, 'initializer')! != null) {
			return resolveNodeValue(compiler.node(node, 'initializer')!, { ...context, depth });
		} else if (compiler.node(compiler.parent(node)!, 'name')!) {
			return {
				value: `${String(compiler.value(compiler.node(compiler.parent(node)!, 'name')!, 'text'))}.${compiler.text(compiler.node(node, 'name')!)}`,
				node,
			};
		} else {
			return { value: `${compiler.text(compiler.node(node, 'name')!)}`, node };
		}
	}

	// Resolve values of variables.
	else if (compiler.is(node, 'Identifier')) {
		const declarations = resolveDeclarations(node, { compiler });
		if (declarations.length > 0) {
			const resolved = resolveNodeValue(declarations[0], { ...context, depth });
			if (context.strict || resolved != null) {
				return resolved;
			}
		}

		if (context.strict) {
			return undefined;
		}

		return { value: compiler.text(node), node };
	}

	// Fallthrough
	//  - "my-value" as string
	//  - <any>"my-value"
	//  - ("my-value")
	else if (
		compiler.is(node, 'AsExpression') ||
		compiler.is(node, 'TypeAssertionExpression') ||
		compiler.is(node, 'ParenthesizedExpression')
	) {
		return resolveNodeValue(compiler.node(node, 'expression')!, { ...context, depth });
	}

	// static get is() {
	//    return "my-element";
	// }
	else if (
		(compiler.is(node, 'GetAccessor') ||
			compiler.is(node, 'MethodDeclaration') ||
			compiler.is(node, 'FunctionDeclaration')) &&
		compiler.node(node, 'body')! != null
	) {
		for (const stm of compiler.nodes(compiler.node(node, 'body')!, 'statements')) {
			if (compiler.is(stm, 'ReturnStatement')) {
				return resolveNodeValue(compiler.node(stm, 'expression')!, { ...context, depth });
			}
		}
	}

	// [1, 2]
	else if (compiler.is(node, 'ArrayLiteralExpression')) {
		return {
			node,
			value: compiler
				.nodes(node, 'elements')
				.map((el) => resolveNodeValue(el, { ...context, depth })?.value),
		};
	}

	if (compiler.is(node, 'TypeAliasDeclaration')) {
		return resolveNodeValue(compiler.node(node, 'type')!, { ...context, depth });
	}

	if (compiler.is(node, 'LiteralTypeNode')) {
		return resolveNodeValue(compiler.node(node, 'literal')!, { ...context, depth });
	}

	if (compiler.is(node, 'TypeReferenceNode')) {
		return resolveNodeValue(compiler.node(node, 'typeName')!, { ...context, depth });
	}

	return undefined;
}

function applyPrefixUnaryOperatorToValue(value: any, operator: string): any {
	if (typeof value === 'object' && value != null) {
		return value;
	}

	switch (operator) {
		case 'MinusToken':
			return -value;
		case 'ExclamationToken':
			return !value;
		case 'PlusToken':
			return +value;
	}

	return value;
}
