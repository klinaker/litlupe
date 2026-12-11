import type { CompilerNode } from '../compiler-interface.js';
import type {
	AnalyzerDeclarationVisitContext,
	ComponentFeatureCollection,
} from '../flavors/analyzer-flavor.js';

import { prepareRefineEmitMap } from '../util/get-refine-emit-map.js';
import { refineFeature } from './flavor/refine-feature.js';
import { visitFeatures } from './flavor/visit-features.js';
import { mergeFeatures } from './merge/merge-features.js';

/**
 * Discovers features for a given node using flavors
 * @param node
 * @param context
 */
export function discoverFeatures(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentFeatureCollection {
	const { collection, refineEmitMap } = prepareRefineEmitMap();

	// Discovers features for "node" using flavors
	visitFeatures(node, context, {
		event: (event) => refineFeature('event', event, context, refineEmitMap),
		member: (memberResult) => refineFeature('member', memberResult, context, refineEmitMap),
		csspart: (cssPart) => refineFeature('csspart', cssPart, context, refineEmitMap),
		cssproperty: (cssProperty) => refineFeature('cssproperty', cssProperty, context, refineEmitMap),
		method: (method) => refineFeature('method', method, context, refineEmitMap),
		slot: (slot) => refineFeature('slot', slot, context, refineEmitMap),
	});

	// Merge features that were found
	const mergedCollection = mergeFeatures(collection, context);

	return mergedCollection;
}
