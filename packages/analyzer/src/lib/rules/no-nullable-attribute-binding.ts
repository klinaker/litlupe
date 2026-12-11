import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { HtmlNodeAttrAssignmentKind } from '../analyze/types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../analyze/types/html-node/html-node-attr-types.js';
import { rangeFromHtmlNodeAttr } from '../analyze/util/range-util.js';
import { extractBindingTypes } from './util/type/extract-binding-types.js';

/**
 * This rule validates that "null" and "undefined" types are not bound in an attribute binding.
 */
const rule: RuleModule = {
	id: 'no-nullable-attribute-binding',
	meta: {
		priority: 'high',
	},
	visitHtmlAssignment(assignment, context) {
		// Only validate "expression" kind bindings.
		if (assignment.kind !== HtmlNodeAttrAssignmentKind.EXPRESSION) {
			return;
		}

		// Only validate "attribute" bindings because these will coerce null|undefined to a string.
		const { htmlAttr } = assignment;
		if (htmlAttr.kind !== HtmlNodeAttrKind.ATTRIBUTE) {
			return;
		}

		const { typeB } = extractBindingTypes(assignment, context);
		const isAssignableToNull = context.operation.contains(typeB, 'null');

		// Test if removing "undefined" or "null" from typeB would work and suggest using "ifDefined".
		if (isAssignableToNull || context.operation.contains(typeB, 'undefined')) {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `This attribute binds the type '${context.operation.typeText(typeB)}' which can end up binding the string '${
					isAssignableToNull ? 'null' : 'undefined'
				}'.`,
				fixMessage: "Use the 'ifDefined' directive?",
				fix: () => ({
					message: `Use the 'ifDefined' directive.`,
					actions: [
						{
							kind: 'changeAssignment',
							assignment,
							newValue: `ifDefined(${context.operation.text(context.operation.nodeAt(assignment.expression)!)})`,
						},
					],
				}),
			});
		}
	},
};

export default rule;
