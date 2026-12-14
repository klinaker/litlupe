import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { isHtmlMember } from '../analyze/parse/parse-html-data/html-tag.js';
import { HtmlNodeAttrAssignmentKind } from '../analyze/types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../analyze/types/html-node/html-node-attr-types.js';
import { rangeFromHtmlNodeAttr } from '../analyze/util/range-util.js';
import { extractBindingTypes } from './util/type/extract-binding-types.js';
import { isAssignableBindingUnderSecuritySystem } from './util/type/is-assignable-binding-under-security-system.js';

/**
 * This rule validates that complex types are not used within an expression in an attribute binding.
 */
const rule: RuleModule = {
	id: 'no-complex-attribute-binding',
	meta: {
		priority: 'medium',
	},
	visitHtmlAssignment(assignment, context) {
		// Only validate attribute bindings, because you are able to assign complex types in property bindings.
		const { htmlAttr } = assignment;
		if (htmlAttr.kind !== HtmlNodeAttrKind.ATTRIBUTE) {
			return;
		}

		// Ignore element expressions
		if (assignment.kind === HtmlNodeAttrAssignmentKind.ELEMENT_EXPRESSION) {
			return;
		}

		const { typeA, typeB } = extractBindingTypes(assignment, context);

		// Don't validate directives in this rule, because they are assignable even though they are complex types (functions).
		if (context.operation.isDirective(typeB)) {
			return;
		}

		let message: string | undefined;

		if (!context.operation.isPrimitive(typeB)) {
			if (
				isAssignableBindingUnderSecuritySystem(htmlAttr, { typeA, typeB }, context) !== undefined
			) {
				// This is binding via a security sanitization system, let it do
				// this check. Apparently complex values are OK to assign here.
				return;
			}
			message = `You are binding a non-primitive type '${context.operation.typeText(typeB)}'. This could result in binding the string "[object Object]".`;
		} else if (!context.operation.isPrimitive(typeA)) {
			// A custom converter owns the conversion from an attribute value to the property type.
			// Keep boolean attributes and security-system checks on their normal paths.
			const target = context.htmlStore.getHtmlAttrTarget(htmlAttr);
			const hasCustomConverter =
				target != null && isHtmlMember(target) && target.declaration?.meta?.hasConverter === true;
			if (hasCustomConverter && assignment.kind !== HtmlNodeAttrAssignmentKind.BOOLEAN) {
				isAssignableBindingUnderSecuritySystem(htmlAttr, { typeA, typeB }, context);
				return;
			}
			message = `You are assigning the primitive '${context.operation.typeText(typeB)}' to a non-primitive type '${context.operation.typeText(typeA)}'.`;
		}

		if (message == null) {
			return;
		}

		const newModifier = '.';
		const property = context.htmlStore.getHtmlAttrTarget({
			...htmlAttr,
			kind: HtmlNodeAttrKind.PROPERTY,
			modifier: newModifier,
		});
		if (!property) {
			context.report({ location: rangeFromHtmlNodeAttr(htmlAttr), message });
			return;
		}
		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message,
			fixMessage: `Use '${newModifier}' binding instead?`,
			fix: () => ({
				message: `Use '${newModifier}' modifier instead`,
				actions: [
					{
						kind: 'changeAttributeModifier',
						htmlAttr,
						newModifier,
					},
				],
			}),
		});
	},
};

export default rule;
