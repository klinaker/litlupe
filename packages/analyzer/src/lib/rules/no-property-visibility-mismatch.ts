import type { ComponentMember } from '@litlupe/web-component-analyzer';

import { resolveLocation } from '@litlupe/web-component-analyzer';

import type { CompilerNode } from '../analyze/compiler-interface.js';
import type {
	RuleFixAction,
	RuleFixActionChangeRange,
} from '../analyze/types/rule/rule-fix-action.js';
import type { RuleModuleContext } from '../analyze/types/rule/rule-module-context.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { findChild, getNodeIdentifier } from '../analyze/util/ast-util.js';
import { makeSourceFileRange, rangeFromNode } from '../analyze/util/range-util.js';

/**
 * Returns the identifier of the decorator used on the member if any
 * @param member
 * @param context
 */
const getDecoratorIdentifier = (
	member: ComponentMember,
	context: RuleModuleContext,
): CompilerNode | undefined => {
	const decorator = resolveLocation(member.meta?.node?.decorator, context.operation);

	if (decorator == null) {
		return undefined;
	}

	return getNodeIdentifier(decorator, context.operation);
};

/**
 * This rule detects mismatches with property visibilities and the decorators
 * they were defined with.
 */
const rule: RuleModule = {
	id: 'no-property-visibility-mismatch',
	meta: {
		priority: 'medium',
	},
	visitComponentMember(member, context) {
		// Only run this rule on members of "property" kind
		if (member.kind !== 'property') {
			return;
		}

		// Get the decorator of the property if any
		const decoratorIdentifier = getDecoratorIdentifier(member, context);
		if (
			decoratorIdentifier == null ||
			context.operation.location(decoratorIdentifier).fileName !== context.file.fileName
		) {
			return;
		}

		// Get the decorator of interest
		const decoratorName = context.operation.text(decoratorIdentifier);
		const hasInternalDecorator = decoratorName === 'internalProperty';
		const hasPropertyDecorator = decoratorName === 'property';
		const hasStateDecorator = decoratorName === 'state';
		const isStateProperty = member.meta?.state === true;

		// Handle cases where an internal state decorator is used, but the property is public
		if (
			(hasInternalDecorator || hasStateDecorator || isStateProperty) &&
			(member.visibility === 'public' || member.visibility == null)
		) {
			const inJsFile = context.file.fileName.endsWith('.js');
			const internalDecorator = hasStateDecorator
				? '@state'
				: hasInternalDecorator
					? '@internalProperty'
					: '@property({state: true})';

			context.report({
				location: rangeFromNode(decoratorIdentifier, context.operation),
				message: `'${member.propName}' is marked as an internal property (${internalDecorator}) but is publicly accessible.`,
				...(inJsFile
					? {
							// We are in Javascript context. Add "@protected" or "@private" JSDoc
						}
					: {
							// We are in Typescript context. Add "protected" or "private" keyword
							fixMessage: "Change the property access to 'private' or 'protected'?",
							fix: () => {
								// Make sure we operate on a property declaration
								const propertyDeclaration = resolveLocation(member.node, context.operation);

								if (
									propertyDeclaration == null ||
									!context.operation.is(propertyDeclaration, 'PropertyDeclaration')
								) {
									return [];
								}

								const modifiers = ['protected', 'private'] as const;
								const publicModifier = context.operation
									.nodes(propertyDeclaration, 'modifiers')
									.find((modifier) => context.operation.is(modifier, 'PublicKeyword'));

								if (publicModifier != null) {
									const range = rangeFromNode(publicModifier, context.operation);
									return modifiers.map((keyword) => ({
										message: `Change to '${keyword}'`,
										actions: [
											{
												kind: 'changeRange',
												range,
												newText: keyword,
											} satisfies RuleFixActionChangeRange,
										],
									}));
								}

								const propertyIdentifier = context.operation.node(propertyDeclaration, 'name');
								if (propertyIdentifier != null) {
									const pos = context.operation.start(propertyIdentifier);
									const range = makeSourceFileRange({ start: pos, end: pos });
									return modifiers.map((keyword) => ({
										message: `Add '${keyword}' modifier`,
										actions: [
											{
												kind: 'changeRange',
												range,
												newText: `${keyword} `,
											} satisfies RuleFixActionChangeRange,
										],
									}));
								}

								return [];
							},
						}),
			});
		}

		// Handle cases where @property decorator is used, but the property is not public
		else if (hasPropertyDecorator && !isStateProperty && member.visibility !== 'public') {
			context.report({
				location: rangeFromNode(decoratorIdentifier, context.operation),
				message: `'${member.propName}' is not publicly accessible but is marked as a public property (@property).`,
				fixMessage: "Use the '@state' decorator instead?",
				fix: () => {
					// Return a code action that can replace the identifier of the decorator
					const newText = `state`;

					// Change identifier to "internal property"
					const actions: RuleFixAction[] = [
						{
							kind: 'changeIdentifier',
							identifier: context.operation.location(decoratorIdentifier),
							newText,
						},
					];

					// Find the object literal node (the config of the "@property" decorator)
					const objectLiteralNode = findChild(
						context.operation.parent(decoratorIdentifier),
						(node) => context.operation.is(node, 'ObjectLiteralExpression'),
						context.operation,
					);

					if (objectLiteralNode != null) {
						// Remove the configuration if the config doesn't have any shared properties with the "state" config
						const hasStateConfig = context.operation
							.nodes(objectLiteralNode, 'properties')
							.some((propertyNode) => {
								const nameNode = context.operation.node(propertyNode, 'name');
								return nameNode != null && context.operation.text(nameNode) === 'hasChanged';
							});
						if (!hasStateConfig) {
							actions.push({
								kind: 'changeRange',
								range: rangeFromNode(objectLiteralNode, context.operation),
								newText: '',
							});
						}
					}

					return {
						message: `Change to '${newText}'`,
						actions,
					};
				},
			});
		}
	},
};

export default rule;
