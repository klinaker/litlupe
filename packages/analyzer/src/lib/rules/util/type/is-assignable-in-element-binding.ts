import type { CompilerType } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';

/**
 * Checks that the type represents a Lit 2 directive, which is the only valid
 * value for element expressions.
 */
export function isAssignableInElementBinding(
	htmlAttr: HtmlNodeAttr,
	type: CompilerType,
	context: RuleModuleContext,
): boolean | undefined {
	// TODO (justinfagnani): is there a better way to determine if the
	// type *contains* any, rather than *is* any?
	if (!context.operation.isDirective(type, 2) && context.operation.typeInfo(type).kind !== 'any') {
		if (context.operation.isDirective(type, 1)) {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `Type '${context.operation.typeText(type)}' is a lit-html 1.0 directive, not a Lit 2 directive'`,
			});
		} else {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `Type '${context.operation.typeText(type)}' is not a Lit 2 directive'`,
			});
		}
		return false;
	}

	return true;
}
