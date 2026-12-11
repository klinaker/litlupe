import type { LitCompletionDetails } from '@litlupe/analyzer';
import type { CompletionEntryDetails } from 'typescript';

import type { LitLupePluginContext } from '../litlupe-plugin-context.js';

export function translateCompletionDetails(
	completionDetails: LitCompletionDetails,
	context: LitLupePluginContext,
): CompletionEntryDetails {
	return {
		name: completionDetails.name,
		kind: context.ts.ScriptElementKind.label,
		kindModifiers: '',
		displayParts: [
			{
				text: completionDetails.primaryInfo,
				kind: 'text',
			},
		],
		documentation:
			completionDetails.secondaryInfo == null
				? []
				: [
						{
							kind: 'text',
							text: completionDetails.secondaryInfo,
						},
					],
	};
}
