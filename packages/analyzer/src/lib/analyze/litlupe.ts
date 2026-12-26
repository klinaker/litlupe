import type { LitIndexEntry } from './document-analyzer/html/lit-html-document-analyzer.js';
import type { LitLupeContext } from './litlupe-context.js';
import type { TextDocument } from './parse/document/text-document/text-document.js';
import type { FormatCodeSettings } from './types/format-code-settings.js';
import type { LitClosingTagInfo } from './types/lit-closing-tag-info.js';
import type { LitCodeFix } from './types/lit-code-fix.js';
import type { LitCompletionDetails } from './types/lit-completion-details.js';
import type { LitCompletion } from './types/lit-completion.js';
import type { LitDefinition } from './types/lit-definition.js';
import type { LitDiagnostic } from './types/lit-diagnostic.js';
import type { LitFormatEdit } from './types/lit-format-edit.js';
import type { LitQuickInfo } from './types/lit-quick-info.js';
import type { LitRenameInfo, InternalLitRenameInfo } from './types/lit-rename-info.js';
import type { LitRenameLocation } from './types/lit-rename-location.js';
import type { DocumentOffset, Range, SourceFilePosition } from './types/range.js';

import { ComponentAnalyzer } from './component-analyzer/component-analyzer.js';
import { LitCssDocumentAnalyzer } from './document-analyzer/css/lit-css-document-analyzer.js';
import { LitHtmlDocumentAnalyzer } from './document-analyzer/html/lit-html-document-analyzer.js';
import {
	registrationTagNameRange,
	renameLocationsForTagName,
} from './document-analyzer/html/rename-locations/rename-locations-for-tag-name.js';
import { CssDocument } from './parse/document/text-document/css-document/css-document.js';
import { HtmlDocument } from './parse/document/text-document/html-document/html-document.js';
import { getNodeAtPosition } from './util/ast-util.js';
import {
	makeSourceFileRange,
	sfRangeToDocumentRange,
	documentRangeToSFRange,
} from './util/range-util.js';

export class LitLupe {
	private litHtmlDocumentAnalyzer = new LitHtmlDocumentAnalyzer();
	private litCssDocumentAnalyzer = new LitCssDocumentAnalyzer();
	private componentAnalyzer = new ComponentAnalyzer();

	constructor(private context: LitLupeContext) {}

	private getDefinitionAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
	): LitDefinition | undefined {
		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);
		if (document == null) {
			return undefined;
		}

		this.context.updateComponents(fileName);

		if (document instanceof CssDocument) {
			return this.litCssDocumentAnalyzer.getDefinitionAtOffset(document, offset, this.context);
		} else if (document instanceof HtmlDocument) {
			return this.traceHtml('htmlService.getDefinition', () =>
				this.litHtmlDocumentAnalyzer.getDefinitionAtOffset(document, offset, this.context),
			);
		}
		return;
	}

	/**
	 * Yields entries that describe regions of code in the given file, and
	 * what the analyzer knows about them.
	 *
	 * This is useful for generating a static index of analysis output. Two such
	 * indexing systems are Kythe and the Language Server Index Format.
	 */
	private *indexFileInOperation(fileName: string) {
		this.context.updateComponents(fileName);
		const documents = this.getDocumentsInFile(fileName);
		for (const document of documents) {
			if (document instanceof HtmlDocument) {
				yield* this.litHtmlDocumentAnalyzer.indexFile(document, this.context);
			}
		}
	}

	private getQuickInfoAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
	): LitQuickInfo | undefined {
		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);
		if (document == null) {
			return undefined;
		}

		this.context.updateComponents(fileName);

		if (document instanceof CssDocument) {
			return this.litCssDocumentAnalyzer.getQuickInfoAtOffset(document, offset, this.context);
		} else if (document instanceof HtmlDocument) {
			return this.traceHtml('htmlService.getQuickInfo', () =>
				this.litHtmlDocumentAnalyzer.getQuickInfoAtOffset(document, offset, this.context),
			);
		}
		return;
	}

	private getRenameInfoAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
	): InternalLitRenameInfo | undefined {
		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);
		if (document != null) {
			if (document instanceof CssDocument) {
				return undefined;
			} else if (document instanceof HtmlDocument) {
				this.context.updateComponents(fileName);
				return this.litHtmlDocumentAnalyzer.getRenameInfoAtOffset(document, offset, this.context);
			}
		} else {
			const nodeUnderCursor = getNodeAtPosition(
				this.context.operation.sourceFile(fileName)!,
				position,
				this.context.operation,
			);
			if (nodeUnderCursor == null) {
				return undefined;
			}

			if (this.context.operation.is(nodeUnderCursor, 'StringLiteralLike')) {
				this.context.updateComponents(fileName);
				const literal = this.context.operation.location(nodeUnderCursor);
				const tagName = String(this.context.operation.value(nodeUnderCursor, 'text'));
				const definition = this.context.definitionStore
					.getDefinitionsForTagName(tagName)
					.find((item) =>
						Array.from(item.tagNameNodes).some(
							({ fileName, start, end }) =>
								fileName === literal.fileName && start === literal.start && end === literal.end,
						),
					);
				const range = registrationTagNameRange(this.context.operation, nodeUnderCursor, tagName);
				if (definition != null && range != null) {
					return {
						fullDisplayName: tagName,
						displayName: tagName,
						range,
						kind: 'label',
						target: definition,
					};
				}
			}
		}
		return;
	}

	private getClosingTagAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
	): LitClosingTagInfo | undefined {
		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);
		if (document == null) {
			return undefined;
		}

		this.context.updateComponents(fileName);

		if (document instanceof HtmlDocument) {
			return this.traceHtml('htmlService.getClosingTag', () =>
				this.litHtmlDocumentAnalyzer.getClosingTagAtOffset(document, offset),
			);
		}
		return;
	}

	private getCompletionDetailsAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
		name: string,
	): LitCompletionDetails | undefined {
		this.context.updateComponents(fileName);

		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);
		if (document == null) {
			return undefined;
		}

		if (document instanceof CssDocument) {
			return this.litCssDocumentAnalyzer.getCompletionDetailsAtOffset(
				document,
				offset,
				name,
				this.context,
			);
		} else if (document instanceof HtmlDocument) {
			return this.litHtmlDocumentAnalyzer.getCompletionDetailsAtOffset(
				document,
				offset,
				name,
				this.context,
			);
		}
		return;
	}

	private getCompletionsAtPositionInOperation(
		fileName: string,
		position: SourceFilePosition,
	): LitCompletion[] | undefined {
		const { document, offset } = this.getDocumentAndOffsetAtPosition(fileName, position);

		if (document == null) {
			return undefined;
		}

		this.context.updateComponents(fileName);

		if (document instanceof CssDocument) {
			return this.litCssDocumentAnalyzer.getCompletionsAtOffset(document, offset, this.context);
		} else if (document instanceof HtmlDocument) {
			return this.traceHtml('htmlService.getCompletions', () =>
				this.litHtmlDocumentAnalyzer.getCompletionsAtOffset(document, offset, this.context),
			);
		}
		return;
	}

	private getDiagnosticsInFileInOperation(fileName: string): LitDiagnostic[] {
		this.context.setContextBase({ fileName, timeout: 7000, throwOnCancellation: true });

		this.context.updateComponents(fileName);
		this.context.updateDependencies(fileName);

		const documents = this.getDocumentsInFile(fileName);

		const diagnostics: LitDiagnostic[] = [];

		// Get diagnostics for components definitions in this file
		const definitions = this.context.definitionStore.getDefinitionsWithDeclarationInFile({
			fileName,
		});
		for (const definition of definitions) {
			if (this.context.isCancellationRequested) {
				break;
			}

			diagnostics.push(...this.componentAnalyzer.getDiagnostics(definition, this.context));
		}

		// Get diagnostics for components in this file
		const declarations = this.context.definitionStore.getComponentDeclarationsInFile({ fileName });
		for (const declaration of declarations) {
			if (this.context.isCancellationRequested) {
				break;
			}

			diagnostics.push(...this.componentAnalyzer.getDiagnostics(declaration, this.context));
		}

		// Get diagnostics for documents in this file
		for (const document of documents) {
			if (this.context.isCancellationRequested) {
				break;
			}

			if (document instanceof CssDocument) {
				diagnostics.push(...this.litCssDocumentAnalyzer.getDiagnostics(document, this.context));
			} else if (document instanceof HtmlDocument) {
				diagnostics.push(...this.litHtmlDocumentAnalyzer.getDiagnostics(document, this.context));
			}
		}

		return diagnostics;
	}

	private getCodeFixesAtPositionRangeInOperation(
		fileName: string,
		sourceFileRange: Range,
	): LitCodeFix[] {
		const { document } = this.getDocumentAndOffsetAtPosition(fileName, sourceFileRange.start);

		this.context.updateComponents(fileName);
		this.context.updateDependencies(fileName);

		// Return fixes for intersecting document
		if (document instanceof HtmlDocument) {
			return this.traceHtml('htmlService.getCodeFixes', () =>
				this.litHtmlDocumentAnalyzer.getCodeFixesAtOffsetRange(
					document,
					sfRangeToDocumentRange(document, sourceFileRange),
					this.context,
				),
			);
		}

		// Else, return fixes for components in this file
		else {
			const definitions = this.context.definitionStore.getDefinitionsWithDeclarationInFile({
				fileName,
			});
			for (const definition of definitions) {
				const result = this.componentAnalyzer.getCodeFixesAtOffsetRange(
					definition,
					makeSourceFileRange(sourceFileRange),
					this.context,
				);
				if (result.length > 0) {
					return result;
				}
			}

			const components = this.context.definitionStore.getComponentDeclarationsInFile({ fileName });
			for (const component of components) {
				const result = this.componentAnalyzer.getCodeFixesAtOffsetRange(
					component,
					makeSourceFileRange(sourceFileRange),
					this.context,
				);
				if (result.length > 0) {
					return result;
				}
			}
		}

		return [];
	}

	private getFormatEditsInFileInOperation(
		fileName: string,
		settings: FormatCodeSettings,
	): LitFormatEdit[] {
		const documents = this.getDocumentsInFile(fileName);

		return documents.flatMap((document) => {
			if (document instanceof CssDocument) {
				return [];
			} else if (document instanceof HtmlDocument) {
				return this.traceHtml('htmlService.format', () =>
					this.litHtmlDocumentAnalyzer.getFormatEdits(document, settings),
				);
			}

			return [];
		});
	}

	getDefinitionAtPosition(
		fileName: string,
		position: SourceFilePosition,
	): LitDefinition | undefined {
		return this.context.withOperation(fileName, () => {
			return this.getDefinitionAtPositionInOperation(fileName, position);
		});
	}

	getQuickInfoAtPosition(fileName: string, position: SourceFilePosition): LitQuickInfo | undefined {
		return this.context.withOperation(fileName, () => {
			return this.getQuickInfoAtPositionInOperation(fileName, position);
		});
	}

	getRenameInfoAtPosition(
		fileName: string,
		position: SourceFilePosition,
	): LitRenameInfo | undefined {
		return this.context.withOperation(fileName, () => {
			const info = this.getRenameInfoAtPositionInOperation(fileName, position);
			return info == null
				? undefined
				: {
						kind: info.kind,
						displayName: info.displayName,
						fullDisplayName: info.fullDisplayName,
						range: info.range,
					};
		});
	}

	getRenameLocationsAtPosition(
		fileName: string,
		position: SourceFilePosition,
		newName?: string,
	): LitRenameLocation[] {
		return this.context.withOperation(fileName, () => {
			const info = this.getRenameInfoAtPositionInOperation(fileName, position);
			if (info == null || this.context.isCancellationRequested) {
				return [];
			}
			return renameLocationsForTagName(info.target.tagName, this.context, newName);
		});
	}

	getClosingTagAtPosition(
		fileName: string,
		position: SourceFilePosition,
	): LitClosingTagInfo | undefined {
		return this.context.withOperation(fileName, () => {
			return this.getClosingTagAtPositionInOperation(fileName, position);
		});
	}

	getCompletionDetailsAtPosition(
		fileName: string,
		position: SourceFilePosition,
		name: string,
	): LitCompletionDetails | undefined {
		return this.context.withOperation(fileName, () => {
			return this.getCompletionDetailsAtPositionInOperation(fileName, position, name);
		});
	}

	getCompletionsAtPosition(
		fileName: string,
		position: SourceFilePosition,
	): LitCompletion[] | undefined {
		return this.context.withOperation(fileName, () => {
			return this.getCompletionsAtPositionInOperation(fileName, position);
		});
	}

	getDiagnosticsInFile(fileName: string): LitDiagnostic[] {
		return this.context.withOperation(fileName, () => {
			return this.getDiagnosticsInFileInOperation(fileName);
		});
	}

	getCodeFixesAtPositionRange(fileName: string, sourceFileRange: Range): LitCodeFix[] {
		return this.context.withOperation(fileName, () => {
			return this.getCodeFixesAtPositionRangeInOperation(fileName, sourceFileRange).map((fix) => ({
				...fix,
				actions: fix.actions.map((action) => ({
					...action,
					fileName: action.fileName ?? fileName,
				})),
			}));
		});
	}

	getFormatEditsInFile(fileName: string, settings: FormatCodeSettings): LitFormatEdit[] {
		return this.context.withOperation(fileName, () => {
			return this.getFormatEditsInFileInOperation(fileName, settings);
		});
	}

	indexFile(fileName: string): LitIndexEntry[] {
		return this.context.withOperation(fileName, () =>
			Array.from(this.indexFileInOperation(fileName), (entry) => ({
				fileName,
				range: documentRangeToSFRange(
					entry.document,
					'node' in entry ? entry.node.location.name : entry.attribute.location.name,
				),
				definition: entry.definition,
				...('node' in entry
					? { kind: entry.kind, node: { kind: entry.node.kind, tagName: entry.node.tagName } }
					: {
							kind: entry.kind,
							attribute: { kind: entry.attribute.kind, name: entry.attribute.name },
						}),
			})),
		);
	}

	private traceHtml<T>(name: string, fn: () => T): T {
		const tracer = this.context.tracer;
		return tracer ? tracer.span(name, 'service.html', fn) : fn();
	}

	private getDocumentAndOffsetAtPosition(
		fileName: string,
		position: SourceFilePosition,
	): { document: TextDocument | undefined; offset: DocumentOffset } {
		const tracer = this.context.tracer;
		const document = tracer
			? tracer.span(
					'documentStore.getDocumentAtPosition',
					'analyzer.parse',
					() =>
						this.context.documentStore.getDocumentAtPosition(
							fileName,
							position,
							this.context.config,
							this.context.operation,
						),
					{ file: tracer.sanitizePath(fileName) },
				)
			: this.context.documentStore.getDocumentAtPosition(
					fileName,
					position,
					this.context.config,
					this.context.operation,
				);

		return {
			document,
			offset: document != null ? document.virtualDocument.sfPositionToDocumentOffset(position) : -1,
		};
	}

	private getDocumentsInFile(fileName: string): TextDocument[] {
		const tracer = this.context.tracer;
		if (!tracer) {
			return this.context.documentStore.getDocumentsInFile(
				fileName,
				this.context.config,
				this.context.operation,
			);
		}
		return tracer.span(
			'documentStore.getDocumentsInFile',
			'analyzer.parse',
			() =>
				this.context.documentStore.getDocumentsInFile(
					fileName,
					this.context.config,
					this.context.operation,
				),
			{ file: tracer.sanitizePath(fileName) },
		);
	}
}
