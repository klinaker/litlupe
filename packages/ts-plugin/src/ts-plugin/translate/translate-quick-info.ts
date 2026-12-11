import type { LitQuickInfo } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { QuickInfo } from 'typescript';

import { translateRange } from './translate-range.js';

export function translateQuickInfo(quickInfo: LitQuickInfo, tsModule: typeof ts): QuickInfo {
	return {
		kind: tsModule.ScriptElementKind.label,
		kindModifiers: '',
		textSpan: translateRange(quickInfo.range),
		displayParts: [
			{
				text: quickInfo.primaryInfo,
				kind: 'text',
			},
		],
		documentation:
			quickInfo.secondaryInfo == null
				? []
				: [
						{
							kind: 'text',
							text: quickInfo.secondaryInfo,
						},
					],
	};
}
