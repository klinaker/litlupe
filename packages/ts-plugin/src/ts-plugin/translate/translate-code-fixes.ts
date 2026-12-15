import type { LitCodeFix } from '@litlupe/analyzer';
import type { CodeFixAction } from 'typescript';

import { translateRange } from './translate-range.js';

export function translateCodeFixes(codeFixes: LitCodeFix[]): CodeFixAction[] {
	return codeFixes.map((fix) => ({
		fixName: fix.name,
		description: fix.message,
		changes: Array.from(
			Map.groupBy(fix.actions, (action) => action.fileName),
			([fileName, actions]) => ({
				fileName,
				textChanges: actions.map(({ range, newText }) => ({
					span: translateRange(range),
					newText,
				})),
			}),
		),
	}));
}
