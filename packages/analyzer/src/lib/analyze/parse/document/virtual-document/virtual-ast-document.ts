import type {
	CompilerNode as Expression,
	CompilerNode as Node,
	CompilerNode as TaggedTemplateExpression,
	LitCompilerOperation,
} from '../../../compiler-interface.js';
import type {
	DocumentOffset,
	DocumentRange,
	Range,
	SourceFilePosition,
	SourceFileRange,
} from '../../../types/range.js';
import type { TemplateExpression, VirtualDocument } from './virtual-document.js';

import { intersects, makeSourceFileRange } from '../../../util/range-util.js';

function getPartLength(part: Node, operation: LitCompilerOperation): number {
	const parent = operation.parent(part);
	const end =
		parent != null && operation.is(parent, 'TemplateSpan')
			? operation.start(operation.node(parent, 'literal')!)
			: operation.end(part);
	return end - operation.fullStart(part);
}

export class VirtualAstDocument implements VirtualDocument {
	readonly fileName: string;
	readonly location: SourceFileRange;
	private readonly parts: (TemplateExpression | string)[];

	private _text?: string;

	get text(): string {
		if (this._text == null) {
			let str = '';

			let prevPart = '';
			this.parts.forEach((part, i) => {
				const isLastPart = i >= this.parts.length - 1;

				if (typeof part === 'string') {
					str += part.substring(i === 0 ? 0 : 1, part.length - (isLastPart ? 0 : 2));
					prevPart = part;
				} else {
					const length = part.length + 3;
					const expressionIndex = (i - 1) / 2;
					const substitution = this.substituteExpression(
						length,
						part,
						prevPart,
						this.parts[i + 1] as string,
						expressionIndex,
					);
					str += substitution;
				}
			});

			this._text = str;
		}

		return this._text;
	}

	getPartsAtDocumentRange(range: DocumentRange): (TemplateExpression | string)[] {
		if (range == null) {
			return this.parts;
		}

		const resultParts: (TemplateExpression | string)[] = [];

		let offset = 0;
		this.parts.forEach((part, i) => {
			const isLastPart = i >= this.parts.length - 1;
			const startOffset = offset;

			if (typeof part === 'string') {
				const startPadding = i === 0 ? 0 : 1;
				const endPadding = isLastPart ? 0 : 2;

				offset += part.length;

				const literalPartRange: Range = {
					start: startOffset + startPadding,
					end: offset - endPadding,
				};

				if (
					(range.start < literalPartRange.start && range.end > literalPartRange.end) ||
					intersects(range.start + 1, literalPartRange) ||
					intersects(range.end - 1, literalPartRange)
				) {
					const strStart = Math.max(literalPartRange.start, range.start);
					const strEnd = Math.min(literalPartRange.end, range.end);

					const substr = this.text.substring(strStart, strEnd);
					resultParts.push(substr);
				}
			} else {
				offset += part.length;

				const expressionPartRange: Range = {
					start: startOffset,
					end: offset,
				};

				if (intersects(expressionPartRange, range)) {
					resultParts.push(part);
				}
			}
		});

		return resultParts;
	}

	sfPositionToDocumentOffset(position: SourceFilePosition): DocumentOffset {
		return position - this.location.start;
	}

	documentOffsetToSFPosition(offset: DocumentOffset): SourceFilePosition {
		return this.location.start + offset;
	}

	constructor(
		parts: (TemplateExpression | string)[],
		location: SourceFileRange,
		fileName: string,
		operation: LitCompilerOperation,
	);
	constructor(astNode: TaggedTemplateExpression, operation: LitCompilerOperation);
	constructor(
		astNodeOrParts: TaggedTemplateExpression | (TemplateExpression | string)[],
		locationOrOperation: SourceFileRange | LitCompilerOperation,
		fileName?: string,
		operation?: LitCompilerOperation,
	) {
		operation = operation ?? (locationOrOperation as LitCompilerOperation);
		const location = locationOrOperation as SourceFileRange;
		if (Array.isArray(astNodeOrParts)) {
			this.parts = astNodeOrParts.map((p, i) =>
				typeof p === 'string'
					? `${i !== 0 ? '}' : ''}${p}${i !== astNodeOrParts.length - 1 ? '${' : ''}`
					: p,
			);
			this.location = location!;
			this.fileName = fileName!;
		} else {
			const { expressionParts, literalParts } = getPartsFromTaggedTemplate(
				astNodeOrParts,
				operation,
			);

			// Text contains both the ` of the template string and ${  +  }.
			// Strip these chars and make it possible to substitute even ${ and }!
			this.parts = [];
			literalParts.forEach((p, i) => {
				const expressionPart = expressionParts[i];
				this.parts.push(
					operation.text(p).slice(i === 0 ? 1 : 0, expressionPart == null ? -1 : undefined),
				);
				if (expressionPart != null) {
					this.parts.push({
						...operation.location(expressionPart),
						fullStart: operation.fullStart(expressionPart),
						text: operation.text(expressionPart),
						length: getPartLength(expressionPart, operation),
					});
				}
			});

			this.location = makeSourceFileRange({
				start: operation.start(operation.node(astNodeOrParts, 'template')!) + 1,
				end: operation.end(operation.node(astNodeOrParts, 'template')!) - 1,
			});

			this.fileName = operation.location(astNodeOrParts).fileName;
		}
	}

	protected substituteExpression(
		length: number,
		expression: TemplateExpression,
		prev: string,
		next: string | undefined,
		index: number,
	): string {
		// During editing, an empty ${} still occupies three characters in the source.
		if (length === 3) {
			return '___';
		}
		const indexString = index.toString(36);
		if (indexString.length > length - 2) {
			throw new Error('Too many expressions in this template: ' + indexString);
		}
		// To support element expressions, where we substitute into attribute name
		// position, we create a unique substitution by using the expression index
		//
		// We need this substitution to be valid in HTML for all valid lit-html
		// expression positions - so it must be a valid unquoted attribute value,
		// attribute name, and text content. Ideally the substitution would also
		// be a valid tag name to support some analysis of Lit 2 static templates.
		//
		// Example substitution:
		//
		//     html`<a href=${u}>${text}</a>`
		//
		// becomes:
		//
		//     html`<a href=__0_>_____1_</a>`
		return '_'.repeat(length - indexString.length - 1) + indexString + '_';
	}
}

function getPartsFromTaggedTemplate(
	astNode: TaggedTemplateExpression,
	operation: LitCompilerOperation,
): { expressionParts: Expression[]; literalParts: Node[] } {
	const expressionParts: Expression[] = [];
	const literalParts: Node[] = [];

	const template = operation.node(astNode, 'template')!;
	if (operation.is(template, 'TemplateExpression')) {
		literalParts.push(operation.node(template, 'head')!);

		for (const templateSpan of operation.nodes(template, 'templateSpans')) {
			const expression = operation.node(templateSpan, 'expression')!;
			expressionParts.push(expression);
			literalParts.push(operation.node(templateSpan, 'literal')!);
		}
	} else if (operation.is(template, 'NoSubstitutionTemplateLiteral')) {
		literalParts.push(template);
	}

	return { expressionParts, literalParts };
}
