import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { VisitFeatureEmitMap } from './visit-features.js';

import { arrayDefined } from '../../util/array-util.js';
import { visitFeaturesWithVisitMaps } from './visit-features.js';

/**
 * Uses flavors to find global features
 * @param node
 * @param context
 * @param emitMap
 */
export function visitGlobalFeatures<ReturnType>(
	node: CompilerNode,
	context: AnalyzerVisitContext,
	emitMap: Partial<VisitFeatureEmitMap>,
): void {
	const visitMaps = arrayDefined(context.flavors.map((flavor) => flavor.discoverGlobalFeatures));

	visitFeaturesWithVisitMaps(node, context, visitMaps, emitMap);
}
