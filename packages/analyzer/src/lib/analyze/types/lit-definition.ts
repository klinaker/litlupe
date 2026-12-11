import type { SourceFileRange } from './range.js';

export interface LitDefinitionTarget {
	fileName: string;
	range: SourceFileRange;
	name?: string;
}

export interface LitDefinition {
	fromRange: SourceFileRange;
	targets: LitDefinitionTarget[];
}
