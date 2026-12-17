import type { HtmlNode } from '../analyze/types/html-node/html-node-types.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { isCustomElementTagName } from '../analyze/util/is-valid-name.js';
import { rangeFromHtmlNode } from '../analyze/util/range-util.js';

// List taken from https://html.spec.whatwg.org/multipage/syntax.html#void-elements
// and parse5 list of void elements: https://github.com/inikulin/parse5/blob/86f09edd5a6840ab2269680b0eef2945e78c38fd/packages/parse5/lib/serializer/index.ts#L7-L26
const VOID_ELEMENTS = new Set([
	'area',
	'base',
	'basefont',
	'bgsound',
	'br',
	'col',
	'embed',
	'frame',
	'hr',
	'img',
	'input',
	'keygen',
	'link',
	'meta',
	'param',
	'source',
	'track',
	'wbr',
]);

function hasSelfClosingSyntax(node: HtmlNode): boolean {
	const { end } = node.location.startTag;
	// A trailing slash can belong to an unquoted attribute value, as in <p data-path=/docs/>.
	return (
		node.document.virtualDocument.text.endsWith('/>', end) &&
		node.attributes.at(-1)?.location.end !== end - 1
	);
}

function implicitCloseTrigger(node: HtmlNode): string | undefined {
	const { startTag, end } = node.location;
	if (
		end < startTag.end ||
		node.document.virtualDocument.text[end] !== '<' ||
		hasSelfClosingSyntax(node)
	) {
		return;
	}

	// parse5 can close several elements at the same token. Only trust a matching
	// sibling or enclosing end tag, since incomplete templates can end at a child token.
	let parent = node.parent;
	while (parent?.location.end === end) {
		parent = parent.parent;
	}
	if (parent?.location.endTag?.start === end) {
		return `</${parent.tagName}>`;
	}
	const siblings = parent?.children ?? node.document.rootNodes;
	const next = siblings.find((sibling) => sibling.location.startTag.start === end);
	return next && `<${next.tagName}>`;
}

const rule: RuleModule = {
	id: 'no-unclosed-tag',
	meta: {
		priority: 'low',
	},
	visitHtmlNode(htmlNode, context) {
		if (VOID_ELEMENTS.has(htmlNode.tagName.toLowerCase()) || htmlNode.location.endTag != null) {
			return;
		}

		const { tagName } = htmlNode;
		const trigger = implicitCloseTrigger(htmlNode);

		context.report({
			location: rangeFromHtmlNode(htmlNode),
			message: trigger
				? `${trigger} implicitly closes <${tagName}>. Place </${tagName}> before ${trigger}.`
				: `This tag isn't closed.${isCustomElementTagName(tagName) ? ' Custom elements cannot be self closing.' : ''}`,
		});
	},
};

export default rule;
