import type { CompilerOperation } from './compiler-interface.js';
import type { AnalyzerFlavor } from './flavors/analyzer-flavor.js';
import type { AnalyzerConfig } from './types/analyzer-config.js';
import type { ComponentDeclaration } from './types/component-declaration.js';

/** One analysis operation. Never share these working caches between operations. */
export interface AnalyzerVisitContext {
	compiler: CompilerOperation;
	config: AnalyzerConfig;
	flavors: AnalyzerFlavor[];
	emitContinue?(): void;
	cache: {
		hasUnresolvedDefinitions?: boolean;
		general: Map<string, boolean | string | undefined>;
		declarations: Map<string, ComponentDeclaration>;
	};
}
