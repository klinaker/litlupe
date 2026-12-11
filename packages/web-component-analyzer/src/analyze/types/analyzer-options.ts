import type { AnalyzerFlavor } from '../flavors/analyzer-flavor.js';
import type { AnalyzerConfig } from './analyzer-config.js';

export interface AnalyzerOptions {
	flavors?: AnalyzerFlavor[];
	config?: AnalyzerConfig;
	verbose?: boolean;
}
