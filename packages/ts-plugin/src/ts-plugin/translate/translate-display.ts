import type { LitQuickInfo, LitCompletionDetails } from '@litlupe/analyzer';
import type ts from 'typescript';

import { translateRange } from './translate-range.js';

function display(
	{ primaryInfo, secondaryInfo }: LitQuickInfo | LitCompletionDetails,
	typescript: typeof ts,
) {
	return {
		kind: typescript.ScriptElementKind.label,
		kindModifiers: '',
		displayParts: [{ kind: 'text', text: primaryInfo }],
		documentation: secondaryInfo == null ? [] : [{ kind: 'text', text: secondaryInfo }],
	};
}

export function translateQuickInfo(info: LitQuickInfo, typescript: typeof ts): ts.QuickInfo {
	return { ...display(info, typescript), textSpan: translateRange(info.range) };
}

export function translateCompletionDetails(
	item: LitCompletionDetails,
	typescript: typeof ts,
): ts.CompletionEntryDetails {
	return { ...display(item, typescript), name: item.name };
}
