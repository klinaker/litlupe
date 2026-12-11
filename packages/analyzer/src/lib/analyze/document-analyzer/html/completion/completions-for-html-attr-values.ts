import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNodeAttr } from '../../../types/html-node/html-node-attr-types.js';
import type { LitCompletion } from '../../../types/lit-completion.js';
import type { DocumentPositionContext } from '../../../util/get-position-context-in-document.js';

import { HtmlNodeAttrAssignmentKind } from '../../../types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../../../types/html-node/html-node-attr-types.js';
import { htmlType } from '../../../util/html-type.js';

export function completionsForHtmlAttrValues(
	htmlNodeAttr: HtmlNodeAttr,
	location: DocumentPositionContext,
	{ htmlStore, operation }: LitLupeContext,
): LitCompletion[] {
	// There is not point in showing completions for event listener bindings
	if (htmlNodeAttr.kind === HtmlNodeAttrKind.EVENT_LISTENER) {
		return [];
	}

	// Don't show completions inside assignments with expressions
	if (
		htmlNodeAttr.assignment &&
		htmlNodeAttr.assignment.kind === HtmlNodeAttrAssignmentKind.EXPRESSION
	) {
		return [];
	}

	const htmlTagMember = htmlStore.getHtmlAttrTarget(htmlNodeAttr);
	if (htmlTagMember == null) {
		return [];
	}

	// Special case for handling slot attr as we need to look at its parent
	if (htmlNodeAttr.name === 'slot') {
		const parentHtmlTag =
			htmlNodeAttr.htmlNode.parent && htmlStore.getHtmlTag(htmlNodeAttr.htmlNode.parent);
		if (parentHtmlTag != null && parentHtmlTag.slots.length > 0) {
			return parentHtmlTag.slots.map(
				(slot) =>
					({
						name: slot.name || ' ',
						insert: slot.name || '',
						documentation: slot.description,
						kind: 'enumElement',
					}) as LitCompletion,
			);
		}
	}

	const options = operation
		.literalValues(htmlType(htmlTagMember, operation))
		.map((value) => value.toString());

	return options.map(
		(option) =>
			({
				name: option,
				insert: option,
				kind: 'enumElement',
			}) as LitCompletion,
	);
}
