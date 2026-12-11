import type { Range } from '../../../../../types/range.js';
import type { TemplateExpression as Expression } from '../../../virtual-document/virtual-document.js';
import type { HtmlDocument } from '../html-document.js';

export interface ParseHtmlContext {
	html: string;
	document: HtmlDocument;
	recoverExplicitlyClosedCustomElement: boolean;
	getPartsAtOffsetRange(range: Range): (string | Expression)[];
}
