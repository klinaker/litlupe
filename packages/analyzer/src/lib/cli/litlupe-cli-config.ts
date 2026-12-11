import type { LitLupeRules } from '../analyze/litlupe-config.js';

export type FormatterFormat = 'code' | 'list' | 'markdown';

export interface LitLupeCliConfig {
	debug?: boolean;
	help?: boolean;
	noColor?: boolean;
	maxWarnings?: number;
	outFile?: string;
	failFast?: boolean;
	quiet?: boolean;
	strict?: boolean;
	format?: FormatterFormat;
	rules?: LitLupeRules;
	maxProjectImportDepth?: number;
	maxNodeModuleImportDepth?: number;
}
