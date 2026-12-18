import type { CompilerType, LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttrAssignment } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { isHtmlMember } from '../../../analyze/parse/parse-html-data/html-tag.js';
import { HtmlNodeAttrAssignmentKind } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import { documentRangeToSFRange, rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';
import { isAssignableBindingUnderSecuritySystem } from './is-assignable-binding-under-security-system.js';
import { type AssignabilityTypes, isAssignableToType } from './is-assignable-to-type.js';

export function isAssignableInAttributeBinding(
	htmlAttr: HtmlNodeAttr,
	types: AssignabilityTypes,
	context: RuleModuleContext,
): boolean | undefined {
	const { typeA, typeB } = types;
	const { assignment } = htmlAttr;
	if (assignment == null) {
		return undefined;
	}

	if (assignment.kind === HtmlNodeAttrAssignmentKind.BOOLEAN) {
		if (!isAssignableToType({ typeA, typeB }, context)) {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `Type '${context.operation.typeText(typeB)}' is not assignable to '${context.operation.typeText(typeA)}'`,
			});

			return false;
		}
	} else {
		if (assignment.kind !== HtmlNodeAttrAssignmentKind.STRING) {
			// Purely static attributes are never security checked, they're handled
			// in the lit-html internals as trusted by default, because they can
			// not contain untrusted data, they were written by the developer.
			//
			// For everything else, we may need to apply a different type comparison
			// for some security-sensitive built in attributes and properties (like
			// <script src>).
			const securitySystemResult = isAssignableBindingUnderSecuritySystem(
				htmlAttr,
				{ typeA, typeB },
				context,
			);
			if (securitySystemResult !== undefined) {
				// The security diagnostics take precedence here,
				// and we should not do any more checking.
				return securitySystemResult;
			}
		}

		// A custom converter owns the conversion from an attribute value to the property type.
		// Boolean bindings are handled above and must continue to use their normal type checks.
		const target = context.htmlStore.getHtmlAttrTarget(htmlAttr);
		if (
			target != null &&
			isHtmlMember(target) &&
			target.declaration?.meta?.hasConverter === true &&
			context.operation.isPrimitive(typeB) &&
			!context.operation.isPrimitive(typeA)
		) {
			return true;
		}

		// The HTML `step` attribute accepts the special string value `any`, even
		// though its numeric API is represented as a number in the HTML data.
		// Keep this exception scoped to the native attribute and to numeric or
		// string-valued targets so unrelated attributes do not gain a string
		// escape hatch.
		if (
			htmlAttr.name === 'step' &&
			target != null &&
			isHtmlMember(target) &&
			target.builtIn === true &&
			isStepAnyType(typeB, context.operation) &&
			['number', 'string'].includes(context.operation.typeInfo(typeA).kind)
		) {
			return true;
		}

		const primitiveArrayTypeResult = isAssignableInPrimitiveArray(
			assignment,
			{ typeA, typeB },
			context,
		);
		if (primitiveArrayTypeResult !== undefined) {
			return primitiveArrayTypeResult;
		}

		if (
			!isAssignableToType(types, context, {
				compare: (expected, value) => {
					// Lit renders nullish slot names as "", selecting the default slot.
					if (
						htmlAttr.name === 'slot' &&
						target?.builtIn &&
						['null', 'undefined'].includes(context.operation.typeInfo(value).kind)
					) {
						const parent = htmlAttr.htmlNode.parent;
						const slots = parent ? Array.from(context.htmlStore.getAllSlotsForTag(parent)) : [];
						return slots.length === 0 || slots.some((slot) => slot.name === '');
					}
					return isAssignableToTypeWithStringCoercion(expected, value, context.operation);
				},
			})
		) {
			context.report({
				location: rangeFromHtmlNodeAttr(htmlAttr),
				message: `Type '${context.operation.typeText(typeB)}' is not assignable to '${context.operation.typeText(typeA)}'`,
			});

			return false;
		}
	}

	return true;
}

function isStepAnyType(type: CompilerType, operation: LitCompilerOperation): boolean {
	const info = operation.typeInfo(type);
	if (info.kind === 'literal') {
		return info.literal === 'any' || typeof info.literal === 'number';
	}
	if (info.kind === 'number') {
		return true;
	}
	if (info.kind === 'union') {
		const parts = operation.constituents(type);
		return (
			parts.some((part) => operation.typeInfo(part).literal === 'any') &&
			parts.every((part) => isStepAnyType(part, operation))
		);
	}
	return false;
}

/**
 * Assignability check that simulates string coercion
 * This is used to type check attribute bindings
 * @param typeA
 * @param typeB
 * @param options
 */
export function isAssignableToTypeWithStringCoercion(
	target: CompilerType,
	value: CompilerType,
	operation: LitCompilerOperation,
): boolean | undefined {
	const info = operation.typeInfo(value);
	const accepts = (spec: Parameters<LitCompilerOperation['typeFromSpec']>[0]) =>
		operation.isAssignableTo(operation.typeFromSpec(spec), target);
	if (operation.isDirective(value)) {
		return true;
	}
	switch (info.kind) {
		case 'object':
			return accepts({ kind: 'literal', value: '[object Object]' });
		case 'literal': {
			if (typeof info.literal === 'string') {
				if (info.literal.length === 0 && accepts({ kind: 'literal', value: true })) {
					return true;
				}
				if (
					!isNaN(Number(info.literal)) &&
					accepts({ kind: 'literal', value: Number(info.literal) })
				) {
					return true;
				}
			} else if (typeof info.literal === 'boolean' || typeof info.literal === 'number') {
				if (accepts({ kind: 'literal', value: String(info.literal) })) {
					return true;
				}
			}
			break;
		}
		case 'boolean':
			return accepts({
				kind: 'union',
				types: [
					{ kind: 'literal', value: 'true' },
					{ kind: 'literal', value: 'false' },
				],
			});
		case 'number':
			if (accepts({ kind: 'string' })) {
				return true;
			}
			break;
	}
	return undefined;
}

/**
 * Certain attributes like "role" are string literals, but should be type checked
 *   by comparing each item in the white-space-separated array against typeA
 * @param assignment
 * @param typeA
 * @param typeB
 * @param context
 */
function isAssignableInPrimitiveArray(
	assignment: HtmlNodeAttrAssignment,
	{ typeA, typeB }: { typeA: CompilerType; typeB: CompilerType },
	context: RuleModuleContext,
): boolean | undefined {
	// Only check "STRING" and "EXPRESSION" for now
	if (
		assignment.kind !== HtmlNodeAttrAssignmentKind.STRING &&
		assignment.kind !== HtmlNodeAttrAssignmentKind.EXPRESSION
	) {
		return undefined;
	}

	// Check if typeA is marked as a "primitive array type"
	if (
		context.htmlStore.getHtmlAttrTarget(assignment.htmlAttr)?.typeSpec?.list === true &&
		typeof context.operation.typeInfo(typeB).literal === 'string'
	) {
		// Split a value like: "button listitem" into ["button", " ", "listitem"]
		const valuesAndWhitespace = (context.operation.typeInfo(typeB).literal as string).split(
			/(\s+)/g,
		);
		const valuesNotAssignable: string[] = [];

		const startOffset = assignment.location.start;
		let offset = 0;

		for (const value of valuesAndWhitespace) {
			// Check all non-whitespace values
			if (value.match(/\s+/) == null && value !== '') {
				// Make sure that the the value is assignable to the union
				if (
					!isAssignableToType(
						{ typeA, typeB: context.operation.typeFromSpec({ kind: 'literal', value }) },
						context,
						{
							compare: (target, value) =>
								isAssignableToTypeWithStringCoercion(target, value, context.operation),
						},
					)
				) {
					valuesNotAssignable.push(value);

					// If the assignment kind is "STRING" we can report diagnostics directly on the value in the HTML
					if (assignment.kind === 'STRING') {
						context.report({
							location: documentRangeToSFRange(assignment.htmlAttr.document, {
								start: startOffset + offset,
								end: startOffset + offset + value.length,
							}),
							message: `The value '${value}' is not assignable to '${context.operation.typeText(typeA)}'`,
						});
					}
				}
			}

			offset += value.length;
		}

		// If the assignment kind as "EXPRESSION" report a single diagnostic on the attribute name
		if (assignment.kind === 'EXPRESSION' && valuesNotAssignable.length > 0) {
			const multiple = valuesNotAssignable.length > 1;
			context.report({
				location: rangeFromHtmlNodeAttr(assignment.htmlAttr),
				message: `The value${multiple ? 's' : ''} ${valuesNotAssignable.map((v) => `'${v}'`).join(', ')} ${
					multiple ? 'are' : 'is'
				} not assignable to '${context.operation.typeText(typeA)}'`,
			});
		}

		return valuesNotAssignable.length === 0;
	}

	return undefined;
}
