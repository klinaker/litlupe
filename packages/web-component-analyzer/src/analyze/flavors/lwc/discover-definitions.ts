import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getLwcComponent } from './utils.js';

export function discoverDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	const { compiler } = context;
	if (compiler.is(node, 'ClassDeclaration')) {
		const lwc = getLwcComponent(node, context);
		if (lwc) {
			return [
				{
					tagName: lwc.tagName,
					tagNameNode:
						compiler.nodes(node, 'heritageClauses')[0] == null
							? undefined
							: compiler.nodes(compiler.nodes(node, 'heritageClauses')[0], 'types')[0],
					declarationNode: node,
				},
			];
		}
	}
	return undefined;
}
