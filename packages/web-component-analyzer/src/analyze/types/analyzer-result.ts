import type { CompilerLocation } from '../compiler-interface.js';
import type { ComponentDeclaration, ComponentFeatures } from './component-declaration.js';
import type { ComponentDefinition } from './component-definition.js';

/**
 * The result returned after components have been analyzed.
 */
export interface AnalyzerResult {
	sourceFile: CompilerLocation;
	componentDefinitions: ComponentDefinition[];
	declarations?: ComponentDeclaration[];
	globalFeatures?: ComponentFeatures;
}
