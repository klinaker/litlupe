import type { AnalyzerHtmlStore } from '../analyze/store/analyzer-html-store.js';
import type { IHtmlNodeAttrEventListener } from '../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { HtmlNodeAttrKind } from '../analyze/types/html-node/html-node-attr-types.js';
import { HtmlNodeKind } from '../analyze/types/html-node/html-node-types.js';
import { suggestTargetForHtmlAttr } from '../analyze/util/attribute-util.js';
import { isValidAttributeName } from '../analyze/util/is-valid-name.js';
import { rangeFromHtmlNodeAttr } from '../analyze/util/range-util.js';

function suggestedEventName(htmlAttr: IHtmlNodeAttrEventListener, htmlStore: AnalyzerHtmlStore) {
	const name = suggestTargetForHtmlAttr(htmlAttr, htmlStore)?.name;
	// Dispatched event names need not be safe to insert into a tagged template.
	if (!name || !isValidAttributeName(name) || /[\s\p{Cc}<`\\]|\$\{/u.test(name)) {
		return;
	}
	const normalized = name.toLowerCase();
	const duplicate = htmlAttr.htmlNode.attributes.some(
		(attr) => attr.kind === HtmlNodeAttrKind.EVENT_LISTENER && attr.name === normalized,
	);
	return duplicate ? undefined : name;
}

/**
 * This rule validates that only known events are used in event listener bindings.
 */
const rule: RuleModule = {
	id: 'no-unknown-event',
	meta: {
		priority: 'low',
	},
	visitHtmlAttribute(htmlAttr, context) {
		const { htmlStore, config } = context;

		// Ignore "style" and "svg" attrs because I don't yet have all data for them.
		if (htmlAttr.htmlNode.kind !== HtmlNodeKind.NODE) {
			return;
		}

		// Only validate event listener bindings.
		if (htmlAttr.kind !== HtmlNodeAttrKind.EVENT_LISTENER) {
			return;
		}

		if (
			htmlStore.getHtmlAttrTarget(htmlAttr) != null ||
			htmlStore.getHtmlTag(htmlAttr.htmlNode) == null
		) {
			return;
		}

		const location = rangeFromHtmlNodeAttr(htmlAttr);
		const name = context.file.text.slice(location.start, location.end);
		// The HTML parser lowercases names and replaces interpolations with placeholders.
		if (name.toLowerCase() !== htmlAttr.name) {
			return;
		}

		const suggestedName = suggestedEventName(htmlAttr, htmlStore);
		const declaration = `If this is a custom event, add '@fires ${name}' to the emitting component's JSDoc`;
		context.report({
			location,
			message: `Unknown event '${name}'.`,
			fixMessage: suggestedName == null ? undefined : `Did you mean '@${suggestedName}'?`,
			suggestion: config.dontSuggestConfigChanges
				? `${declaration}.`
				: `${declaration} or list '${name}' in 'globalEvents'.`,
			fix:
				suggestedName == null
					? undefined
					: () => ({
							message: `Change event to '@${suggestedName}'`,
							// The edit range already excludes the @ modifier.
							actions: [{ kind: 'changeAttributeName', newName: suggestedName, htmlAttr }],
						}),
		});
	},
};

export default rule;
