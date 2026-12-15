import type { LitRenameLocation } from '@litlupe/analyzer';
import type { RenameLocation } from 'typescript';

import { translateRange } from './translate-range.js';

export function translateRenameLocations(renameLocations: LitRenameLocation[]): RenameLocation[] {
	return renameLocations.map(({ fileName, prefixText, suffixText, range }) => ({
		fileName,
		prefixText,
		suffixText,
		textSpan: translateRange(range),
	}));
}
