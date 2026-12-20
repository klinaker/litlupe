import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';
import type { AssignabilityTypes } from './is-assignable-to-type.js';

import { rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';
import { bindingTarget } from './binding-target.js';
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
		// A display conversion can recover the base signature instead of the
		// instantiated one on a concrete subclass. Keep the receiver's native type.
		const op = context.operation;
		const { target, tag } = bindingTarget(htmlAttr, context);
		const owner = (tag ?? context.htmlStore.getHtmlTag(htmlAttr.htmlNode))?.declaration;
		const inherited = owner && target?.declaration && target.declaration.declaration !== owner;
		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message: `Type '${op.typeText(typeB)}' is not assignable to '${op.typeText(typeA, inherited ? 'native' : 'display')}'`,
		});

		return false;
	}

	return true;
}
