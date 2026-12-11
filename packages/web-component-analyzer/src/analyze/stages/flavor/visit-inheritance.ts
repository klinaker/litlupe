import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { InheritanceResult } from '../../flavors/analyzer-flavor.js';

/**
 * Uses flavors to find inheritance for a node
 * @param node
 * @param context
 * @param emit
 * @param visitSet
 */
export function visitInheritance(
	node: CompilerNode,
	context: AnalyzerVisitContext,
	emit: (result: InheritanceResult) => void,
	visitSet?: Set<CompilerNode>,
): void {
	for (const flavor of context.flavors) {
		const result = flavor.discoverInheritance?.(node, context);
		if (result != null) {
			emit(result);
		}
	}
}
