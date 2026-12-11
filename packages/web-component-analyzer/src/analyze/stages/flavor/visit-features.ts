import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type {
	AnalyzerDeclarationVisitContext,
	AnalyzerFlavor,
	FeatureVisitReturnTypeMap,
} from '../../flavors/analyzer-flavor.js';
import type { ComponentFeature } from '../../types/features/component-feature.js';

import { arrayDefined } from '../../util/array-util.js';
import { forEachChild } from '../../util/compiler-util.js';

export type VisitFeatureEmitMap = {
	[K in ComponentFeature]: (result: FeatureVisitReturnTypeMap[K][]) => void;
};

/**
 * Uses flavors to find features for a node
 * @param node
 * @param context
 * @param emitMap
 */
export function visitFeatures<ReturnType>(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
	emitMap: Partial<VisitFeatureEmitMap>,
): void {
	const visitMaps = arrayDefined(context.flavors.map((flavor) => flavor.discoverFeatures));

	visitFeaturesWithVisitMaps(node, context, visitMaps, emitMap);
}

/**
 * Uses flavors to find features for a node, using a visit map
 * @param node
 * @param context
 * @param visitMaps
 * @param emitMap
 */
export function visitFeaturesWithVisitMaps<ReturnType>(
	node: CompilerNode,
	context: AnalyzerVisitContext,
	visitMaps: NonNullable<AnalyzerFlavor['discoverFeatures']>[],
	emitMap: Partial<VisitFeatureEmitMap>,
): void {
	const compiler = context.compiler;
	for (const feature of context.config.features || []) {
		// Visit all features: always "continue"
		for (const functionMap of visitMaps) {
			const func = functionMap?.[feature];
			const value = func?.(node, context as any);

			if (value != null) {
				emitMap[feature]?.(value as any);
			}
		}
	}

	// Visit child nodes
	forEachChild(node, compiler, (child) => {
		visitFeaturesWithVisitMaps(child, context, visitMaps, emitMap);
	});
}
