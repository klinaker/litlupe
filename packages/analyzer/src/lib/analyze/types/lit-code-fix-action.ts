import type { SourceFileRange } from './range.js';

export interface LitCodeFixAction {
	fileName: string;
	range: SourceFileRange;
	newText: string;
}
