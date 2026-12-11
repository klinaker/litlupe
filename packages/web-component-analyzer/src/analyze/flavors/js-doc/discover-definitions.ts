import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { resolveLocation } from '../../util/compiler-util.js';
import { getNodeIdentifier } from '../../util/resolve-declarations.js';
import { parseJsDocForNode } from './parse-js-doc-for-node.js';

/**
 * Discovers definitions using "@customElement" or "@element" jsdoc
 * @param node
 * @param context
 */
export function discoverDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	const compiler = context.compiler;
	// /** @customElement my-element */ myClass extends HTMLElement { ... }
	if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
		const identifier = getNodeIdentifier(node, context);

		return parseJsDocForNode(
			node,
			['customelement', 'element'],
			(tagNode, { name }) => {
				return {
					tagName: name || '',

					identifierNode: identifier,
					tagNameNode: resolveLocation(tagNode, compiler),
				};
			},
			context,
		);
	}

	return;
}
