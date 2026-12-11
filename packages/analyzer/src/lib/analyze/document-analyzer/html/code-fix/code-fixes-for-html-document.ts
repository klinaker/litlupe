import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlDocument } from '../../../parse/document/text-document/html-document/html-document.js';
import type { LitCodeFix } from '../../../types/lit-code-fix.js';
import type { DocumentRange } from '../../../types/range.js';

import { arrayDefined } from '../../../util/array-util.js';
import { documentRangeToSFRange, intersects } from '../../../util/range-util.js';
import { converRuleFixToLitCodeFix } from '../../../util/rule-fix-util.js';

export function codeFixesForHtmlDocument(
	htmlDocument: HtmlDocument,
	range: DocumentRange,
	context: LitLupeContext,
): LitCodeFix[] {
	return arrayDefined(
		context.rules
			.getDiagnosticsFromDocument(htmlDocument, context)
			.filter(({ diagnostic }) =>
				intersects(documentRangeToSFRange(htmlDocument, range), diagnostic.location),
			)
			.map(({ diagnostic }) => diagnostic.fix?.()),
	)
		.flat()
		.map((ruleFix) => converRuleFixToLitCodeFix(ruleFix, context));
}
