import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { discoverDefinitions } from './discover-definitions.js';
import { discoverGlobalFeatures } from './discover-global-features.js';

/**
 * Flavors for analyzing jsx related features
 */
export const jsxFlavor: AnalyzerFlavor = {
	discoverDefinitions,
	definitionKinds: ['InterfaceDeclaration'],
	discoverGlobalFeatures,
};
