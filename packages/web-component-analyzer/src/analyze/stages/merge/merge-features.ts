import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { ComponentFeatureCollection } from '../../flavors/analyzer-flavor.js';

import {
	mergeCssParts,
	mergeCssProperties,
	mergeEvents,
	mergeMethods,
	mergeSlots,
} from './merge-feature.js';
import { mergeMembers } from './merge-members.js';

/**
 * Merges all features in collections of features
 * @param collection
 * @param context
 */
export function mergeFeatures(
	collection: ComponentFeatureCollection | ComponentFeatureCollection[],
	context: AnalyzerVisitContext,
): ComponentFeatureCollection {
	if (Array.isArray(collection)) {
		if (collection.length === 1) {
			return collection[0];
		}

		collection = {
			cssParts: collection.flatMap((c) => c.cssParts),
			cssProperties: collection.flatMap((c) => c.cssProperties),
			events: collection.flatMap((c) => c.events),
			members: collection.flatMap((c) => c.members),
			methods: collection.flatMap((c) => c.methods),
			slots: collection.flatMap((c) => c.slots),
		};

		return mergeFeatures(collection, context);
	}

	return {
		cssParts: mergeCssParts(collection.cssParts),
		cssProperties: mergeCssProperties(collection.cssProperties),
		events: mergeEvents(collection.events),
		members: mergeMembers(collection.members, context),
		methods: mergeMethods(collection.methods),
		slots: mergeSlots(collection.slots),
	};
}
