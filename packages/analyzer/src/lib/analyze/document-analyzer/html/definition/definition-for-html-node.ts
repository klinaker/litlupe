import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNode } from '../../../types/html-node/html-node-types.js';
import type { LitDefinition } from '../../../types/lit-definition.js';

import { definitionTarget } from '../../../util/definition-target.js';
import { rangeFromHtmlNode } from '../../../util/range-util.js';

export function definitionForHtmlNode(
	htmlNode: HtmlNode,
	context: LitLupeContext,
): LitDefinition | undefined {
	const { htmlStore, operation } = context;
	const tag = htmlStore.getHtmlTag(htmlNode);
	if (tag == null || tag.declaration == null) {
		return undefined;
	}

	const target = definitionTarget(tag.declaration.node, operation);
	if (target == null) {
		return undefined;
	}

	return {
		fromRange: rangeFromHtmlNode(htmlNode),
		targets: [target],
	};
}
