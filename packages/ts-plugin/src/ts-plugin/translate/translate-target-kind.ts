import type { LitTargetKind } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { ScriptElementKind } from 'typescript';

export function translateTargetKind(kind: LitTargetKind, tsModule: typeof ts): ScriptElementKind {
	switch (kind) {
		case 'memberFunctionElement':
			return tsModule.ScriptElementKind.memberFunctionElement;
		case 'functionElement':
			return tsModule.ScriptElementKind.functionElement;
		case 'constructorImplementationElement':
			return tsModule.ScriptElementKind.constructorImplementationElement;
		case 'variableElement':
			return tsModule.ScriptElementKind.variableElement;
		case 'classElement':
			return tsModule.ScriptElementKind.classElement;
		case 'interfaceElement':
			return tsModule.ScriptElementKind.interfaceElement;
		case 'moduleElement':
			return tsModule.ScriptElementKind.moduleElement;
		case 'memberVariableElement':
		case 'member':
			return tsModule.ScriptElementKind.memberVariableElement;
		case 'constElement':
			return tsModule.ScriptElementKind.constElement;
		case 'enumElement':
			return tsModule.ScriptElementKind.enumElement;
		case 'keyword':
			return tsModule.ScriptElementKind.keyword;
		case 'alias':
			return tsModule.ScriptElementKind.alias;
		case 'label':
			return tsModule.ScriptElementKind.label;
		default:
			return tsModule.ScriptElementKind.unknown;
	}
}
