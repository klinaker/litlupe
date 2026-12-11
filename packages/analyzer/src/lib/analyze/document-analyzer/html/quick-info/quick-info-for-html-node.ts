import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNode } from '../../../types/html-node/html-node-types.js';
import type { LitQuickInfo } from '../../../types/lit-quick-info.js';

import { documentationForHtmlTag } from '../../../parse/parse-html-data/html-tag.js';
import { rangeFromHtmlNode } from '../../../util/range-util.js';

export function quickInfoForHtmlNode(
	htmlNode: HtmlNode,
	{ htmlStore }: LitLupeContext,
): LitQuickInfo | undefined {
	const htmlTag = htmlStore.getHtmlTag(htmlNode);
	if (htmlTag == null) {
		return undefined;
	}

	return {
		range: rangeFromHtmlNode(htmlNode),
		primaryInfo: `<${htmlNode.tagName}>`,
		secondaryInfo: documentationForHtmlTag(htmlTag, { markdown: true }),
	};
}
