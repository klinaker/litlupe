import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { AnalyzerDeclarationVisitContext } from '../analyzer-flavor.js';

import {
	getMemberVisibilityFromNode,
	getModifiersFromNode,
	hasModifier,
} from '../../util/ast-util.js';
import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';
import { isNamePrivate } from '../../util/text-util.js';

/**
 * Discovers members based on standard vanilla custom element rules
 * @param node
 * @param context
 */
export function discoverMembers(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] | undefined {
	const { compiler } = context;

	// Never pick up members not declared directly on the declaration node being traversed
	if (compiler.parent(node)! !== context.declarationNode) {
		return undefined;
	}

	// static readonly observedAttributes = ["a", "b"] as const;
	if (
		compiler.is(node, 'PropertyDeclaration') &&
		hasModifier(node, 'StaticKeyword', compiler) &&
		compiler.text(compiler.node(node, 'name')!) === 'observedAttributes'
	) {
		return discoverObservedAttributes(compiler.node(node, 'initializer')!, context);
	}

	// static get observedAttributes() { return ['c', 'l']; }
	if (compiler.is(node, 'GetAccessor') && hasModifier(node, 'StaticKeyword', compiler)) {
		if (
			compiler.text(compiler.node(node, 'name')!) === 'observedAttributes' &&
			compiler.node(node, 'body')! != null
		) {
			const members: ComponentMember[] = [];

			// Find either the first "return" statement or the first "array literal expression"
			const arrayLiteralExpression =
				(() => {
					const statement = compiler
						.nodes(compiler.node(node, 'body')!, 'statements')
						.find((statement) => compiler.is(statement, 'ReturnStatement'));
					return statement == null ? undefined : compiler.node(statement, 'expression');
				})() ??
				compiler
					.nodes(compiler.node(node, 'body')!, 'statements')
					.find((statement) => compiler.is(statement, 'ArrayLiteralExpression'));

			if (
				arrayLiteralExpression != null &&
				compiler.is(arrayLiteralExpression, 'ArrayLiteralExpression')
			) {
				// Emit an attribute for each string literal in the array.
				for (const attrNameNode of compiler.nodes(arrayLiteralExpression, 'elements')) {
					const attrName = compiler.is(attrNameNode, 'StringLiteralLike')
						? String(compiler.value(attrNameNode, 'text'))
						: undefined;
					if (attrName == null) {
						continue;
					}

					members.push({
						priority: 'medium',
						node: compiler.location(attrNameNode),
						jsDoc: getJsDoc(attrNameNode, compiler),
						kind: 'attribute',
						attrName,
						type: undefined, // () => ({ kind: "ANY" } as SimpleType),
					});
				}
			}

			return members;
		}
	}

	// class { myProp = "hello"; }
	else if (compiler.is(node, 'PropertyDeclaration') || compiler.is(node, 'PropertySignature')) {
		const { name, initializer } = (() => {
			if (compiler.is(node, 'PropertySignature')) {
				return { name: compiler.node(node, 'name')!, initializer: undefined };
			}
			return {
				name: compiler.node(node, 'name')!,
				initializer: compiler.node(node, 'initializer'),
			};
		})();

		if (
			compiler.is(name, 'Identifier') ||
			compiler.is(name, 'StringLiteralLike') ||
			compiler.is(name, 'PrivateIdentifier')
		) {
			// Always ignore the "prototype" property
			if (String(compiler.value(name, 'text')) === 'prototype') {
				return undefined;
			}

			// Find default value based on initializer
			const resolvedDefaultValue =
				initializer != null ? resolveNodeValue(initializer, context) : undefined;
			const def =
				resolvedDefaultValue != null
					? resolvedDefaultValue.value
					: initializer == null
						? undefined
						: compiler.text(initializer);

			return [
				{
					priority: 'high',
					node: compiler.location(node),
					kind: 'property',
					jsDoc: getJsDoc(node, compiler),
					propName: String(compiler.value(name, 'text')),
					type: typeGetter(compiler.location(node)),
					default: def,
					visibility: getMemberVisibilityFromNode(node, compiler),
					modifiers: getModifiersFromNode(node, compiler),
					//required: isPropertyRequired(node, context.checker),
				},
			];
		}
	}

	// class { set myProp(value: string) { ... } }
	else if (compiler.is(node, 'SetAccessor') || compiler.is(node, 'GetAccessor')) {
		const name = compiler.node(node, 'name')!;
		const parameters = compiler.nodes(node, 'parameters');

		if (compiler.is(name, 'Identifier')) {
			const parameter =
				compiler.is(node, 'SetAccessor') != null && parameters?.length > 0
					? parameters[0]
					: undefined;

			return [
				{
					priority: 'high',
					node: compiler.location(node),
					jsDoc: getJsDoc(node, compiler),
					kind: 'property',
					propName: String(compiler.value(name, 'text')),
					type: typeGetter(compiler.location(parameter ?? node)),
					visibility: getMemberVisibilityFromNode(node, compiler),
					modifiers: getModifiersFromNode(node, compiler),
				},
			];
		}
	}

	// constructor { super(); this.title = "Hello"; }
	else if (compiler.is(node, 'ConstructorDeclaration')) {
		if (compiler.node(node, 'body')! != null) {
			const assignments = compiler
				.nodes(compiler.node(node, 'body')!, 'statements')
				.filter((stmt): stmt is CompilerNode => compiler.is(stmt, 'ExpressionStatement'))
				.map((stmt) => compiler.node(stmt, 'expression')!)
				.filter((exp): exp is CompilerNode => compiler.is(exp, 'BinaryExpression'));

			const members: ComponentMember[] = [];
			for (const assignment of assignments) {
				const left = compiler.node(assignment, 'left')!;
				const right = compiler.node(assignment, 'right')!;

				if (compiler.is(left, 'PropertyAccessExpression')) {
					if (compiler.kind(compiler.node(left, 'expression')!) === 'ThisKeyword') {
						const propName = compiler.text(compiler.node(left, 'name')!);

						const resolvedInitializer = resolveNodeValue(right, context);
						const def = resolvedInitializer != null ? resolvedInitializer.value : undefined; //right.getText();

						members.push({
							priority: 'low',
							node: compiler.location(node),
							kind: 'property',
							propName,
							default: def,
							type: typeGetter(compiler.location(right), true),
							jsDoc: getJsDoc(compiler.parent(assignment)!, compiler),
							visibility: isNamePrivate(propName) ? 'private' : undefined,
						});
					}
				}
			}

			return members;
		}
	}

	return undefined;
}

function discoverObservedAttributes(
	node: CompilerNode | undefined,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] {
	if (node == null) {
		return [];
	}

	const { compiler } = context;
	const resolvedValue = resolveNodeValue(node, { ...context, strict: true });
	const arrayLiteral =
		resolvedValue != null && compiler.is(resolvedValue.node, 'ArrayLiteralExpression')
			? resolvedValue.node
			: undefined;
	if (arrayLiteral == null) {
		return [];
	}

	return discoverObservedAttributeNodes(arrayLiteral, context).flatMap((attrNameNode) => {
		const attrName = resolveNodeValue(attrNameNode, { ...context, strict: true })?.value;
		if (typeof attrName !== 'string') {
			return [];
		}

		return [
			{
				priority: 'medium',
				node: compiler.location(attrNameNode),
				jsDoc: getJsDoc(attrNameNode, compiler),
				kind: 'attribute',
				attrName,
				type: undefined, // () => ({ kind: "ANY" } as SimpleType),
			},
		];
	});
}

function discoverObservedAttributeNodes(
	arrayLiteral: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): CompilerNode[] {
	const { compiler } = context;
	const nodes: CompilerNode[] = [];

	for (const element of compiler.nodes(arrayLiteral, 'elements')) {
		if (compiler.is(element, 'SpreadElement')) {
			const resolvedSpread = resolveNodeValue(compiler.node(element, 'expression')!, {
				...context,
				strict: true,
			});
			if (resolvedSpread != null && compiler.is(resolvedSpread.node, 'ArrayLiteralExpression')) {
				nodes.push(...discoverObservedAttributeNodes(resolvedSpread.node, context));
			}
		} else {
			nodes.push(element);
		}
	}

	return nodes;
}
