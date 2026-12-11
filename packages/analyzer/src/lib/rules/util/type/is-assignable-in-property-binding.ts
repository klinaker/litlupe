import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';
import type { AssignabilityTypes } from './is-assignable-to-type.js';

import { rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';
import { isAssignableBindingUnderSecuritySystem } from './is-assignable-binding-under-security-system.js';
import { isAssignableToType } from './is-assignable-to-type.js';

export function isAssignableInPropertyBinding(
	htmlAttr: HtmlNodeAttr,
	{ typeA, typeB }: AssignabilityTypes,
	context: RuleModuleContext,
): boolean | undefined {
	const securitySystemResult = isAssignableBindingUnderSecuritySystem(
		htmlAttr,
		{ typeA, typeB },
		context,
	);
	if (securitySystemResult !== undefined) {
		// The security diagnostics take precedence here,
		//   and we should not do any more checking.
		return securitySystemResult;
	}

	if (!isAssignableToType({ typeA, typeB }, context)) {
		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message: `Type '${context.operation.typeText(typeB)}' is not assignable to '${context.operation.typeText(typeA)}'`,
		});

		return false;
	}

	return true;
}
