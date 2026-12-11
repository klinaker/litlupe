import type { LitCompletion } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { CompletionEntry, CompletionInfo } from 'typescript';

import { translateRange } from './translate-range.js';
import { translateTargetKind } from './translate-target-kind.js';

export function translateCompletions(
	completions: LitCompletion[],
	tsModule: typeof ts,
): CompletionInfo | undefined {
	const entries = completions.map((completion) => translateCompletion(completion, tsModule));

	if (entries.length > 0) {
		return {
			isGlobalCompletion: false,
			isMemberCompletion: false,
			isNewIdentifierLocation: false,
			entries,
		};
	}

	return undefined;
}

function translateCompletion(completion: LitCompletion, tsModule: typeof ts): CompletionEntry {
	const { importance, kind, insert, name, range } = completion;

	return {
		name,
		kind: translateTargetKind(kind, tsModule),
		kindModifiers: completion.kindModifiers,
		sortText:
			completion.sortText != null
				? completion.sortText
				: importance === 'high'
					? '0'
					: importance === 'medium'
						? '1'
						: '2',
		insertText: insert,
		...(range != null ? { replacementSpan: translateRange(range) } : {}),
	};
}
