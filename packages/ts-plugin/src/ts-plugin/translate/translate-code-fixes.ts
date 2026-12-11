import type { LitCodeFix, LitCodeFixAction } from '@litlupe/analyzer';
import type { CodeFixAction, FileTextChanges, SourceFile } from 'typescript';

import { translateRange } from './translate-range.js';

export function translateCodeFixes(codeFixes: LitCodeFix[], file: SourceFile): CodeFixAction[] {
	return codeFixes.map((codeFix) => translateCodeFix(file, codeFix));
}

function translateCodeFix(file: SourceFile, codeFix: LitCodeFix): CodeFixAction {
	return {
		fixName: codeFix.name,
		description: codeFix.message,
		changes: codeFix.actions.map((action) => translateCodeFixAction(file, action)),
	};
}

function translateCodeFixAction(file: SourceFile, action: LitCodeFixAction): FileTextChanges {
	return {
		fileName: action.fileName ?? file.fileName,
		textChanges: [
			{
				span: translateRange(action.range),
				newText: action.newText,
			},
		],
	};
}
