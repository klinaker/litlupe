import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { discoverDefinitions } from './discover-definitions.js';
import { discoverMembers } from './discover-members.js';
import { excludeNode } from './exclude-node.js';
import { refineFeature } from './refine-feature.js';

/**
 * Flavors for analyzing LitElement related features: https://lit-element.polymer-project.org/
 */
export const litElementFlavor: AnalyzerFlavor = {
	excludeNode,
	discoverDefinitions,
	definitionKinds: ['ClassDeclaration'],
	discoverFeatures: {
		member: discoverMembers,
	},
	refineFeature,
};
