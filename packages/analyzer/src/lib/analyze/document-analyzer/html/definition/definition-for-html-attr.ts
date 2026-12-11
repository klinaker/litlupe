import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNodeAttr } from '../../../types/html-node/html-node-attr-types.js';
import type { LitDefinition } from '../../../types/lit-definition.js';

import { isHtmlEvent, isHtmlMember } from '../../../parse/parse-html-data/html-tag.js';
import { definitionTarget } from '../../../util/definition-target.js';
import { rangeFromHtmlNodeAttr } from '../../../util/range-util.js';

export function definitionForHtmlAttr(
	htmlAttr: HtmlNodeAttr,
	context: LitLupeContext,
): LitDefinition | undefined {
	const { htmlStore, operation } = context;
	const target = htmlStore.getHtmlAttrTarget(htmlAttr);
	if (target == null || (!isHtmlMember(target) && !isHtmlEvent(target))) {
		return undefined;
	}
	const definition = definitionTarget(target.declaration?.node, operation, target.name);
	return definition == null
		? undefined
		: { fromRange: rangeFromHtmlNodeAttr(htmlAttr), targets: [definition] };
}
