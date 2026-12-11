import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode, CompilerLocation } from '../../compiler-interface.js';
import type { JsDocTagParsed } from '../../types/js-doc.js';

import { arrayDefined } from '../../util/array-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';

/**
 * Transforms jsdoc tags to a T array using a "transform"
 * @param node
 * @param tagNames
 * @param transform
 * @param context
 */
export function parseJsDocForNode<T>(
	node: CompilerNode,
	tagNames: string[],
	transform: (tagNode: CompilerLocation | undefined, parsed: JsDocTagParsed) => T | undefined,
	context: AnalyzerVisitContext,
): T[] | undefined {
	const { tags } = getJsDoc(node, context.compiler, tagNames) || {};

	if (tags != null && tags.length > 0) {
		context.emitContinue?.();
		return arrayDefined(tags.map((tag) => transform(tag.node, tag.parsed())));
	}

	return undefined;
}
