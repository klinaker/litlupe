import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getInterfaceKeys } from '../../util/ast-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

/**
 * Visits custom element definitions.
 * @param node
 * @param compiler
 * @param checker
 */
export function discoverDefinitions(
	node: CompilerNode,
	{ compiler }: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	// customElements.define("my-element", MyElement)
	if (compiler.is(node, 'CallExpression')) {
		if (
			compiler.is(compiler.node(node, 'expression')!, 'PropertyAccessExpression') &&
			String(
				compiler.value(compiler.node(compiler.node(node, 'expression')!, 'name')!, 'escapedText'),
			) === 'define'
		) {
			let leftExpression: CompilerNode = compiler.node(
				compiler.node(node, 'expression')!,
				'expression',
			)!;

			// Take "window.customElements" into account and return the "customElements" part
			if (
				compiler.is(leftExpression, 'PropertyAccessExpression') &&
				compiler.is(compiler.node(leftExpression, 'expression')!, 'Identifier') &&
				String(compiler.value(compiler.node(leftExpression, 'expression')!, 'escapedText')) ===
					'window'
			) {
				leftExpression = compiler.node(leftExpression, 'name')!;
			}

			// Check if the "left expression" is called "customElements"
			if (
				compiler.is(leftExpression, 'Identifier') &&
				String(compiler.value(leftExpression, 'escapedText')) === 'customElements' &&
				compiler.node(compiler.node(node, 'expression')!, 'name')! != null &&
				compiler.is(compiler.node(compiler.node(node, 'expression')!, 'name')!, 'Identifier')
			) {
				// Find the arguments of: define("my-element", MyElement)
				const [unresolvedTagNameNode, identifierNode] = compiler.nodes(node, 'arguments');

				// Resolve the tag name node
				// ("my-element", MyElement)
				const resolvedTagNameNode = resolveNodeValue(unresolvedTagNameNode, {
					compiler,
					strict: true,
				});

				if (
					resolvedTagNameNode != null &&
					identifierNode != null &&
					typeof resolvedTagNameNode.value === 'string'
				) {
					const tagName = resolvedTagNameNode.value;
					const tagNameNode = resolvedTagNameNode.node;

					// (___, MyElement)
					if (compiler.is(identifierNode, 'Identifier')) {
						return [
							{
								tagName,
								identifierNode,
								tagNameNode,
							},
						];
					}

					// (___, class { ... })
					else if (
						compiler.is(identifierNode, 'ClassLike') ||
						compiler.is(identifierNode, 'InterfaceDeclaration')
					) {
						return [
							{
								tagName,
								tagNameNode,
								declarationNode: identifierNode,
							},
						];
					}
				}
			}
		}

		return undefined;
	}

	// interface HTMLElementTagNameMap { "my-button": MyButton; }
	if (
		compiler.is(node, 'InterfaceDeclaration') &&
		['HTMLElementTagNameMap', 'ElementTagNameMap'].includes(
			String(compiler.value(compiler.node(node, 'name')!, 'text')),
		)
	) {
		const extensions = getInterfaceKeys(node, { compiler });
		return extensions.map(({ key, keyNode, identifier, declaration }) => ({
			tagName: key,
			tagNameNode: keyNode,
			identifierNode: identifier,
			declarationNode: declaration,
		}));
	}

	return undefined;
}
