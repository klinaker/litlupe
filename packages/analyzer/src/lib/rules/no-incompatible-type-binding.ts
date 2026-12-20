import type { HtmlNodeAttrAssignment } from '../analyze/types/html-node/html-node-attr-assignment-types.js';
import type { RuleModuleContext } from '../analyze/types/rule/rule-module-context.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import {
	LIT_HTML_BOOLEAN_ATTRIBUTE_MODIFIER,
	LIT_HTML_EVENT_LISTENER_ATTRIBUTE_MODIFIER,
	LIT_HTML_PROP_ATTRIBUTE_MODIFIER,
} from '../analyze/constants.js';
import { HtmlNodeAttrAssignmentKind } from '../analyze/types/html-node/html-node-attr-assignment-types.js';
import { bindingTarget } from './util/type/binding-target.js';
import { extractBindingTypes } from './util/type/extract-binding-types.js';
import { isAssignableInAttributeBinding } from './util/type/is-assignable-in-attribute-binding.js';
import { isAssignableInBooleanBinding } from './util/type/is-assignable-in-boolean-binding.js';
import { isAssignableInElementBinding } from './util/type/is-assignable-in-element-binding.js';
import { isAssignableInPropertyBinding } from './util/type/is-assignable-in-property-binding.js';

/**
 * This rule validate if the types of a binding are assignable.
 */
const rule: RuleModule = {
	id: 'no-incompatible-type-binding',
	meta: {
		priority: 'low',
	},
	visitHtmlAssignment(assignment, context) {
		const { htmlAttr } = assignment;
		// Event listeners are validated by no-noncallable-event-binding.
		if (htmlAttr.modifier === LIT_HTML_EVENT_LISTENER_ATTRIBUTE_MODIFIER) {
			return;
		}

		if (assignment.kind === HtmlNodeAttrAssignmentKind.ELEMENT_EXPRESSION) {
			// For element bindings we only care about the expression type
			const { typeB } = extractBindingTypes(assignment, context);
			isAssignableInElementBinding(htmlAttr, typeB, context);
		}

		if (context.htmlStore.getHtmlAttrTarget(htmlAttr) == null) {
			return;
		}

		if (isMatchingArrowCallback(assignment, context)) {
			return;
		}

		const { typeA, typeB, unsupportedInference } = extractBindingTypes(assignment, context);
		if (unsupportedInference != null) {
			return;
		}

		// Validate types based on the binding in which they appear
		switch (htmlAttr.modifier) {
			case LIT_HTML_BOOLEAN_ATTRIBUTE_MODIFIER:
				isAssignableInBooleanBinding(htmlAttr, { typeA, typeB }, context);
				break;

			case LIT_HTML_PROP_ATTRIBUTE_MODIFIER:
				isAssignableInPropertyBinding(htmlAttr, { typeA, typeB }, context);
				break;

			default: {
				isAssignableInAttributeBinding(htmlAttr, { typeA, typeB }, context);
				break;
			}
		}
	},
};

export default rule;

/**
 * Querying the type of an arrow expression also asks TypeScript to check its body.
 * For an ordinary property callback with exactly matching explicit parameter types,
 * the public signature APIs can prove assignability without that unrelated work.
 * Every other case continues through the full native/type conversion path.
 */
function isMatchingArrowCallback(
	assignment: HtmlNodeAttrAssignment,
	context: RuleModuleContext,
): boolean {
	const { operation } = context;
	if (
		assignment.kind !== HtmlNodeAttrAssignmentKind.EXPRESSION ||
		assignment.htmlAttr.modifier !== LIT_HTML_PROP_ATTRIBUTE_MODIFIER
	) {
		return false;
	}
	const expression = operation.nodeAt(assignment.expression)!;
	const parameters = operation.nodes(expression, 'parameters');
	if (
		!operation.is(expression, 'ArrowFunction') ||
		operation.nodes(expression, 'typeParameters').length ||
		parameters.some(
			(parameter) =>
				!operation.node(parameter, 'type') ||
				operation.node(parameter, 'dotDotDotToken') ||
				operation.node(parameter, 'questionToken') ||
				operation.node(parameter, 'initializer'),
		)
	) {
		return false;
	}
	const { target } = bindingTarget(assignment.htmlAttr, context);
	if (target?.type == null) {
		return false;
	}
	const targetType = operation.nonNullable(target.type(operation));
	if (
		['union', 'intersection', 'typeParameter'].includes(operation.typeInfo(targetType).kind) ||
		operation.properties(targetType).length ||
		operation.signatures(targetType, 'construct').length
	) {
		return false;
	}
	const signatures = operation.signatures(targetType, 'call');
	const source = operation.signatureAt(expression);
	if (signatures.length !== 1 || source == null) {
		return false;
	}
	const a = operation.signatureInfo(signatures[0]),
		b = operation.signatureInfo(source);
	if (
		a.typeParameters.length ||
		b.typeParameters.length ||
		a.hasTypePredicate ||
		b.hasTypePredicate ||
		a.parameters.length !== b.parameters.length
	) {
		return false;
	}
	for (let index = 0; index < a.parameters.length; index++) {
		const declaration = operation.declarations(a.parameters[index])[0];
		if (
			declaration == null ||
			!operation.is(declaration, 'Parameter') ||
			operation.node(declaration, 'questionToken') ||
			operation.node(declaration, 'dotDotDotToken') ||
			operation.node(declaration, 'initializer')
		) {
			return false;
		}
		if (
			operation.typeOfSymbol(b.parameters[index], parameters[index]) !==
			operation.typeOfSymbol(a.parameters[index], declaration)
		) {
			return false;
		}
	}
	return (
		operation.typeInfo(a.returnType).kind === 'void' ||
		operation.isAssignableTo(b.returnType, a.returnType)
	);
}
