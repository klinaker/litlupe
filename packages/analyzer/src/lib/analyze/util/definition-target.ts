import type { CompilerLocation, LitCompilerOperation } from '../compiler-interface.js';
import type { LitDefinitionTarget } from '../types/lit-definition.js';

import { getNodeIdentifier } from './ast-util.js';
import { makeSourceFileRange } from './range-util.js';

export function definitionTarget(
	location: CompilerLocation | undefined,
	operation: LitCompilerOperation,
	name?: string,
): LitDefinitionTarget | undefined {
	const node = location == null ? undefined : operation.nodeAt(location);
	if (node == null) {
		return undefined;
	}
	const identifier = getNodeIdentifier(node, operation);
	const target = identifier ?? node;
	return {
		fileName: operation.location(target).fileName,
		range: makeSourceFileRange({ start: operation.start(target), end: operation.end(target) }),
		name: name ?? (identifier == null ? undefined : operation.text(identifier)),
	};
}
