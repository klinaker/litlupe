import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getInterfaceKeys } from '../../util/ast-util.js';

/**
 * Discovers element definitions in "IntrinsicElements"
 * @param node
 * @param context
 */
export function discoverDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	const { compiler } = context;

	if (compiler.is(node, 'InterfaceDeclaration')) {
		if (String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'IntrinsicElements') {
			const extensions = getInterfaceKeys(node, context);
			return extensions.map(({ key, keyNode, identifier, declaration }) => ({
				tagName: key,
				tagNameNode: keyNode,
				identifierNode: identifier,
				declarationNode: declaration,
			}));
		}
	}

	return undefined;
}
