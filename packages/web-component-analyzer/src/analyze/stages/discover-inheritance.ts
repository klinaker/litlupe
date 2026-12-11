import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';
import type { CompilerNode } from '../compiler-interface.js';
import type { InheritanceResult } from '../flavors/analyzer-flavor.js';
import type {
	ComponentDeclarationKind,
	ComponentHeritageClause,
} from '../types/component-declaration.js';

import { visitInheritance } from './flavor/visit-inheritance.js';

/**
 * Uses flavors in order to discover inheritance from one of more nodes.
 * @param startNode
 * @param visitedNodes
 * @param context
 */
export function discoverInheritance(
	startNode: CompilerNode[],
	visitedNodes: Set<CompilerNode>,
	context: AnalyzerVisitContext,
): Required<InheritanceResult> {
	const nodes = Array.isArray(startNode) ? startNode : [startNode];

	let declarationKind: ComponentDeclarationKind | undefined = undefined;
	const heritageClauses: (Omit<ComponentHeritageClause, 'identifier'> & {
		identifier: CompilerNode;
	})[] = [];
	const declarationNodes = new Set<CompilerNode>();

	for (const node of nodes) {
		visitedNodes.add(node);

		// Visit inheritance using flavors
		visitInheritance(node, context, (result) => {
			// Combine results into one single result
			declarationKind = declarationKind || result.declarationKind;

			if (result.declarationNodes != null) {
				for (const node of result.declarationNodes) {
					declarationNodes.add(node);
				}
			}

			if (result.heritageClauses != null) {
				heritageClauses.push(...result.heritageClauses);
			}
		});
	}

	return {
		declarationNodes: Array.from(declarationNodes),
		heritageClauses,
		declarationKind: declarationKind || 'class',
	};
}
