import type { LitCompilerOperation } from '../compiler-interface.js';
import type { LitLupeConfig } from '../litlupe-config.js';
import type { TextDocument } from '../parse/document/text-document/text-document.js';
import type { SourceFilePosition } from '../types/range.js';

export interface AnalyzerDocumentStore {
	getDocumentAtPosition(
		fileName: string,
		position: SourceFilePosition,
		options: LitLupeConfig,
		operation: LitCompilerOperation,
	): TextDocument | undefined;
	getDocumentsInFile(
		fileName: string,
		config: LitLupeConfig,
		operation: LitCompilerOperation,
	): TextDocument[];
}
