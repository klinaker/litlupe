import type { LitCompilerOperation } from '../../compiler-interface.js';
import type { LitLupeConfig } from '../../litlupe-config.js';
import type { TextDocument } from '../../parse/document/text-document/text-document.js';
import type { SourceFilePosition } from '../../types/range.js';
import type { AnalyzerDocumentStore } from '../analyzer-document-store.js';

import { parseDocumentsInSourceFile } from '../../parse/document/parse-documents-in-source-file.js';

export class DefaultAnalyzerDocumentStore implements AnalyzerDocumentStore {
	getDocumentAtPosition(
		fileName: string,
		position: SourceFilePosition,
		options: LitLupeConfig,
		operation: LitCompilerOperation,
	): TextDocument | undefined {
		return parseDocumentsInSourceFile(
			operation.sourceFile(fileName)!,
			{
				htmlTags: options.htmlTemplateTags,
				cssTags: options.cssTemplateTags,
			},
			operation,
			position,
		);
	}

	getDocumentsInFile(
		fileName: string,
		config: LitLupeConfig,
		operation: LitCompilerOperation,
	): TextDocument[] {
		return parseDocumentsInSourceFile(
			operation.sourceFile(fileName)!,
			{
				htmlTags: config.htmlTemplateTags,
				cssTags: config.cssTemplateTags,
			},
			operation,
		);
	}
}
