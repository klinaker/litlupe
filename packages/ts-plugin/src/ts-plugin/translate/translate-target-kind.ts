import type { LitTargetKind } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { ScriptElementKind } from 'typescript';

export function translateTargetKind(kind: LitTargetKind, tsModule: typeof ts): ScriptElementKind {
	return (
		tsModule.ScriptElementKind[kind === 'member' ? 'memberVariableElement' : kind] ??
		tsModule.ScriptElementKind.unknown
	);
}
