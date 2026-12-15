import type { LitDefinition, LitDefinitionTarget } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { DefinitionInfo, DefinitionInfoAndBoundSpan } from 'typescript';

import { translateRange } from './translate-range.js';

export function translateDefinition(
	definition: LitDefinition,
	tsModule: typeof ts,
): DefinitionInfoAndBoundSpan {
	return {
		definitions: definition.targets.map((target) => translateDefinitionInfo(target, tsModule)),
		textSpan: translateRange(definition.fromRange),
	};
}

function translateDefinitionInfo(target: LitDefinitionTarget, tsModule: typeof ts): DefinitionInfo {
	return {
		name: target.name ?? '',
		textSpan: translateRange(target.range),
		fileName: target.fileName,
		containerName: target.fileName,
		kind: tsModule.ScriptElementKind.memberVariableElement,
		containerKind: tsModule.ScriptElementKind.functionElement,
	};
}
