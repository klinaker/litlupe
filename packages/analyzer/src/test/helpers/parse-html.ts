import type { HtmlDocument } from '../../lib/analyze/parse/document/text-document/html-document/html-document.js';

import { parseHtmlDocument } from '../../lib/analyze/parse/document/text-document/html-document/parse-html-document.js';
import { findTaggedTemplates } from '../../lib/analyze/parse/tagged-template/find-tagged-templates.js';
import { prepareAnalyzer } from './analyze.js';

export function parseHtml(html: string): HtmlDocument {
	const { context, sourceFile } = prepareAnalyzer([`html\`${html}\``]);
	return context.compiler.withOperation((operation) => {
		const [template] = findTaggedTemplates(
			operation.sourceFile(sourceFile.fileName)!,
			['html'],
			operation,
		);
		return parseHtmlDocument(template, operation);
	});
}
