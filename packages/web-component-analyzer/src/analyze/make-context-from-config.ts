import type { AnalyzerVisitContext } from './analyzer-visit-context.js';
import type { CompilerOperation } from './compiler-interface.js';
import type { AnalyzerOptions } from './types/analyzer-options.js';

import { DEFAULT_FLAVORS } from './constants.js';
import { ALL_COMPONENT_FEATURES } from './types/features/component-feature.js';

export function makeContextFromConfig(
	compiler: CompilerOperation,
	options: AnalyzerOptions = {},
): AnalyzerVisitContext {
	return {
		compiler,
		flavors: options.flavors ?? DEFAULT_FLAVORS,
		cache: { general: new Map(), declarations: new Map() },
		config: {
			...options.config,
			analyzeDefaultLib: options.config?.analyzeDefaultLib ?? false,
			analyzeDependencies: options.config?.analyzeDependencies ?? false,
			excludedDeclarationNames: options.config?.excludedDeclarationNames ?? [],
			features: options.config?.features ?? ALL_COMPONENT_FEATURES,
		},
	};
}
