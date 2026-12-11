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
	const targetStart = target.range.start;
	const targetEnd = target.range.end;
	const targetFileName = target.fileName;
	const targetName = target.name ?? '';

	return {
		name: targetName,
		textSpan: {
			start: targetStart,
			length: targetEnd - targetStart,
		},
		fileName: targetFileName,
		containerName: targetFileName,
		kind: tsModule.ScriptElementKind.memberVariableElement,
		containerKind: tsModule.ScriptElementKind.functionElement,
	};
}
