import type { CompilerLocation, CompilerTypeSpec } from '../../compiler-interface.js';

export interface LitElementPropertyConfig {
	type?: CompilerTypeSpec | string;
	attribute?: string | boolean;
	node?: {
		type?: CompilerLocation;
		attribute?: CompilerLocation;
		decorator?: CompilerLocation;
	};
	hasConverter?: boolean;
	default?: unknown;
	reflect?: boolean;
	state?: boolean;
}
