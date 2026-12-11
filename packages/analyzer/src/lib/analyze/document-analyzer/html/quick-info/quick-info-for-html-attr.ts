import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNodeAttr } from '../../../types/html-node/html-node-attr-types.js';
import type { LitQuickInfo } from '../../../types/lit-quick-info.js';

import {
	descriptionForTarget,
	targetKindAndTypeText,
} from '../../../parse/parse-html-data/html-tag.js';
import { rangeFromHtmlNodeAttr } from '../../../util/range-util.js';

export function quickInfoForHtmlAttr(
	htmlAttr: HtmlNodeAttr,
	{ htmlStore, operation }: LitLupeContext,
): LitQuickInfo | undefined {
	const target = htmlStore.getHtmlAttrTarget(htmlAttr);
	if (target == null) {
		return undefined;
	}

	return {
		range: rangeFromHtmlNodeAttr(htmlAttr),
		primaryInfo: targetKindAndTypeText(target, { modifier: htmlAttr.modifier, operation }),
		secondaryInfo: descriptionForTarget(target, { markdown: true }),
	};
}
