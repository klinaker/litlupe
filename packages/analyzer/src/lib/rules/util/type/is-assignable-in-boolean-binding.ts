import type { CompilerType } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';
import { isAssignableToType } from './is-assignable-to-type.js';

export function isAssignableInBooleanBinding(
	htmlAttr: HtmlNodeAttr,
	{ typeA, typeB }: { typeA: CompilerType; typeB: CompilerType },
	context: RuleModuleContext,
): boolean | undefined {
	// Check the value bound to the attribute.
	if (
		!isAssignableToType(
			{
				typeA: context.operation.typeFromSpec({
					kind: 'union',
					types: [{ kind: 'boolean' }, { kind: 'undefined' }, { kind: 'null' }],
				}),
				typeB,
			},
			context,
		)
	) {
		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message: `Type '${context.operation.typeText(typeB)}' is not assignable to 'boolean'`,
		});

		return false;
	}

	// Check whether the target attribute accepts a boolean.
	if (
		!isAssignableToType(
			{ typeA, typeB: context.operation.typeFromSpec({ kind: 'boolean' }) },
			context,
		)
	) {
		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message: `Attribute '${htmlAttr.name}' does not accept a boolean binding. Use a regular attribute binding instead.`,
			fix: () => {
				const htmlAttrTarget = context.htmlStore.getHtmlAttrTarget(htmlAttr);
				const newModifier = htmlAttrTarget == null ? '.' : '';

				return {
					message:
						newModifier.length === 0
							? `Remove '${htmlAttr.modifier || ''}' modifier`
							: `Use '${newModifier}' modifier instead`,
					actions: [
						{
							kind: 'changeAttributeModifier',
							htmlAttr,
							newModifier,
						},
					],
				};
			},
		});

		return false;
	}

	return true;
}
