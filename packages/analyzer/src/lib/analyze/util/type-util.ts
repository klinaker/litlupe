import type { CompilerTypeSpec } from '../compiler-interface.js';

/** HTML whitespace-separated values, such as role="button listitem". */
export function makePrimitiveArrayType(type: CompilerTypeSpec): CompilerTypeSpec & { list: true } {
	return { ...type, list: true };
}
