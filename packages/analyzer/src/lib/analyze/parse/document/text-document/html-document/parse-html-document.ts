import type {
	CompilerNode as TaggedTemplateExpression,
	LitCompilerOperation,
} from '../../../../compiler-interface.js';
import type { DocumentRange } from '../../../../types/range.js';
import type { TemplateExpression as Expression } from '../../virtual-document/virtual-document.js';
import type { ParseHtmlContext } from './parse-html-node/parse-html-context.js';

import { VirtualAstHtmlDocument } from '../../virtual-document/virtual-html-document.js';
import { HtmlDocument } from './html-document.js';
import { parseHtmlNodes } from './parse-html-node/parse-html-node.js';
import { parseHtml } from './parse-html-p5/parse-html.js';

export function parseHtmlDocument(
	node: TaggedTemplateExpression,
	operation: LitCompilerOperation,
): HtmlDocument {
	const virtualDocument = new VirtualAstHtmlDocument(node, operation);
	const html = virtualDocument.text;
	const htmlAst = parseHtml(html);
	const document = new HtmlDocument(virtualDocument, []);

	const context: ParseHtmlContext = {
		html,
		document,
		// Compatibility recovery for malformed clone templates passed directly to
		// createElement(...). Recovering a matching explicit end tag avoids cascading
		// parser diagnostics; it does not make the missing opening-tag ">" valid HTML.
		// Qualified/aliased calls and parenthesized arguments retain normal parsing.
		recoverExplicitlyClosedCustomElement: isCreateElementHtmlTemplate(node, operation),
		getPartsAtOffsetRange(range: DocumentRange): (Expression | string)[] {
			return virtualDocument.getPartsAtDocumentRange(range);
		},
	};

	document.rootNodes = parseHtmlNodes(htmlAst.childNodes, undefined, context);

	return document;
}

function isCreateElementHtmlTemplate(
	node: TaggedTemplateExpression,
	operation: LitCompilerOperation,
): boolean {
	const parent = operation.parent(node);
	return (
		parent != null &&
		operation.is(parent, 'CallExpression') &&
		operation.text(operation.node(parent, 'expression')!) === 'createElement'
	);
}
