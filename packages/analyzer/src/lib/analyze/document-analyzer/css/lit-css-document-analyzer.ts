import type { LitLupeContext } from '../../litlupe-context.js';
import type { CssDocument } from '../../parse/document/text-document/css-document/css-document.js';
import type { LitCompletionDetails } from '../../types/lit-completion-details.js';
import type { LitCompletion } from '../../types/lit-completion.js';
import type { LitDefinition } from '../../types/lit-definition.js';
import type { LitDiagnostic } from '../../types/lit-diagnostic.js';
import type { LitQuickInfo } from '../../types/lit-quick-info.js';
import type { DocumentOffset } from '../../types/range.js';

import { definitionTarget } from '../../util/definition-target.js';
import { getPositionContextInDocument } from '../../util/get-position-context-in-document.js';
import { iterableDefined } from '../../util/iterable-util.js';
import { documentRangeToSFRange } from '../../util/range-util.js';
import { LitCssVscodeService } from './lit-css-vscode-service.js';

export class LitCssDocumentAnalyzer {
	private vscodeCssService = new LitCssVscodeService();

	getCompletionDetailsAtOffset(
		document: CssDocument,
		offset: DocumentOffset,
		name: string,
		context: LitLupeContext,
	): LitCompletionDetails | undefined {
		const completionWithName = this.getCompletionsAtOffset(document, offset, context).find(
			(completion) => completion.name === name,
		);

		if (completionWithName == null || completionWithName.documentation == null) {
			return undefined;
		}

		const primaryInfo = completionWithName.documentation;
		if (primaryInfo == null) {
			return undefined;
		}

		return {
			name,
			kind: completionWithName.kind,
			primaryInfo,
		};
	}

	getCompletionsAtOffset(
		document: CssDocument,
		offset: DocumentOffset,
		context: LitLupeContext,
	): LitCompletion[] {
		const tracer = context.tracer;
		return tracer
			? tracer.span('cssService.getCompletions', 'service.css', () =>
					this.vscodeCssService.getCompletions(document, offset, context),
				)
			: this.vscodeCssService.getCompletions(document, offset, context);
	}

	getQuickInfoAtOffset(
		document: CssDocument,
		offset: DocumentOffset,
		context: LitLupeContext,
	): LitQuickInfo | undefined {
		const tracer = context.tracer;
		return tracer
			? tracer.span('cssService.getQuickInfo', 'service.css', () =>
					this.vscodeCssService.getQuickInfo(document, offset, context),
				)
			: this.vscodeCssService.getQuickInfo(document, offset, context);
	}

	getDiagnostics(document: CssDocument, context: LitLupeContext): LitDiagnostic[] {
		const tracer = context.tracer;
		return tracer
			? tracer.span('cssService.getDiagnostics', 'service.css', () =>
					this.vscodeCssService.getDiagnostics(document, context),
				)
			: this.vscodeCssService.getDiagnostics(document, context);
	}

	getDefinitionAtOffset(
		document: CssDocument,
		offset: DocumentOffset,
		context: LitLupeContext,
	): LitDefinition | undefined {
		const positionContext = getPositionContextInDocument(document, offset);
		const word = positionContext.word;

		const start = offset - positionContext.leftWord.length;
		const end = start + word.length;

		// Return definitions for css custom properties
		if (word.startsWith('-')) {
			for (const cssProp of context.htmlStore.getAllCssPropertiesForTag('')) {
				if (cssProp.name === word) {
					const nodes = iterableDefined(
						(cssProp.related ?? [cssProp]).map((property) =>
							definitionTarget(property.declaration?.declaration?.node, context.operation),
						),
					);

					if (nodes.length === 0) {
						return;
					}

					return {
						fromRange: documentRangeToSFRange(document, { start, end }),
						targets: nodes,
					};
				}
			}
		}

		// Return definitions for custom elements
		else {
			const definition = context.definitionStore.getDefinitionForTagName(word);

			if (definition != null && definition.declaration != null) {
				const target = definitionTarget(definition.declaration.node, context.operation);
				if (target == null) {
					return undefined;
				}

				return {
					fromRange: documentRangeToSFRange(document, { start, end }),
					targets: [target],
				};
			}
		}

		return undefined;
	}
}
