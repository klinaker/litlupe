import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getDecorators } from '../../util/ast-util.js';
import { getNodeIdentifier } from '../../util/resolve-declarations.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

/**
 * Visits lit-element related definitions.
 * Specifically it finds the usage of the @customElement decorator.
 * @param node
 * @param context
 */
export function discoverDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	const { compiler } = context;

	// @customElement("my-element")
	if (compiler.is(node, 'ClassDeclaration')) {
		// Visit all decorators on the class
		for (const decorator of getDecorators(node, context)) {
			const callExpression = compiler.node(decorator, 'expression')!;

			// Find "@customElement"
			if (
				compiler.is(callExpression, 'CallExpression') &&
				compiler.is(compiler.node(callExpression, 'expression')!, 'Identifier')
			) {
				const decoratorIdentifierName = String(
					compiler.value(compiler.node(callExpression, 'expression')!, 'escapedText'),
				);

				// Decorators called "customElement"
				if (decoratorIdentifierName === 'customElement') {
					// Resolve the value of the first argument. This is the tag name.
					const unresolvedTagNameNode = compiler.nodes(callExpression, 'arguments')[0];
					const resolvedTagNameNode = resolveNodeValue(unresolvedTagNameNode, {
						compiler,
						strict: true,
					});
					const identifier = getNodeIdentifier(node, context);

					if (resolvedTagNameNode != null && typeof resolvedTagNameNode.value === 'string') {
						return [
							{
								tagName: resolvedTagNameNode.value,
								isRegistration: true,
								tagNameNode: resolvedTagNameNode.node,
								identifierNode: identifier,
							},
						];
					}
				}
			}
		}

		return;
	}

	return;
}
