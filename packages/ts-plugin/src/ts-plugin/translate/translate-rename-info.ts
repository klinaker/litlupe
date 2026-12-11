import type { LitRenameInfo } from '@litlupe/analyzer';
import type ts from 'typescript';
import type { RenameInfo } from 'typescript';

import { translateRange } from './translate-range.js';
import { translateTargetKind } from './translate-target-kind.js';

export function translateRenameInfo(
	{ displayName, fullDisplayName, kind, range }: LitRenameInfo,
	tsModule: typeof ts,
): RenameInfo {
	const triggerSpan = translateRange(range);

	return {
		canRename: true,
		kind: translateTargetKind(kind, tsModule),
		kindModifiers: '',
		displayName,
		fullDisplayName,
		triggerSpan,
	};
}
