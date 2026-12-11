import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { HtmlNodeAttrAssignmentKind } from '../analyze/types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../analyze/types/html-node/html-node-attr-types.js';
import { rangeFromHtmlNodeAttr } from '../analyze/util/range-util.js';
import { extractBindingTypes } from './util/type/extract-binding-types.js';

/**
 * This rule validates that only callable types are used within event binding expressions.
 * This rule catches typos like: @click="onClick()"
 */
const rule: RuleModule = {
	id: 'no-noncallable-event-binding',
	meta: {
		priority: 'high',
	},
	visitHtmlAssignment(assignment, context) {
		// Only validate event listener bindings.
		const { htmlAttr } = assignment;
		if (htmlAttr.kind !== HtmlNodeAttrKind.EVENT_LISTENER) {
			return;
		}

		// These expressions are callable by syntax; querying their types would also check their bodies.
		if (
			assignment.kind === HtmlNodeAttrAssignmentKind.EXPRESSION &&
			(context.operation.is(context.operation.nodeAt(assignment.expression)!, 'ArrowFunction') ||
				context.operation.is(
					context.operation.nodeAt(assignment.expression)!,
					'FunctionExpression',
				))
		) {
			return;
		}

		const { typeB } = extractBindingTypes(assignment, context);

		// Make sure that the expression given to the event listener binding a function or an object with "handleEvent" property.
		if (
			!context.operation.isEventListener(
				typeB,
				context.operation.sourceFile(context.file.fileName)!,
			)
		) {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `You are setting up an event listener with a non-callable type '${context.operation.typeText(typeB)}'`,
			});
		}
	},
};

export default rule;
