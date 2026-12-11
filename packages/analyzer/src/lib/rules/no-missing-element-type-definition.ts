import { resolveLocation } from '@litlupe/web-component-analyzer';

import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { findParent, getNodeIdentifier } from '../analyze/util/ast-util.js';
import { iterableFind } from '../analyze/util/iterable-util.js';
import { rangeFromNode } from '../analyze/util/range-util.js';

/**
 * This rule validates that legacy Polymer attribute bindings are not used.
 */
const rule: RuleModule = {
	id: 'no-missing-element-type-definition',
	meta: {
		priority: 'low',
	},
	visitComponentDefinition(definition, context) {
		// Don't run this rule on non-typescript files and declaration files
		if (context.file.isDeclarationFile || !context.file.fileName.endsWith('.ts')) {
			return;
		}

		// Try to find the tag name node on "interface HTMLElementTagNameMap"
		const htmlElementTagNameMapTagNameNode = iterableFind(
			Array.from(definition.tagNameNodes, (node) => resolveLocation(node, context.operation)),
			(node) =>
				findParent(
					node,
					(node) =>
						context.operation.is(node, 'InterfaceDeclaration') &&
						context.operation.is(context.operation.parent(node)!, 'ModuleBlock') &&
						context.operation.text(context.operation.node(node, 'name')!) ===
							'HTMLElementTagNameMap',
					context.operation,
				) != null,
		);

		// Don't continue if the node was found
		if (htmlElementTagNameMapTagNameNode != null) {
			return;
		}

		// Find the identifier node
		const declarationIdentifier =
			definition.declaration != null
				? getNodeIdentifier(
						resolveLocation(definition.declaration.node, context.operation)!,
						context.operation,
					)
				: undefined;
		if (declarationIdentifier == null) {
			return;
		}

		// Only report diagnostic if the tag is not built in,
		const tag = context.htmlStore.getHtmlTag(definition.tagName);

		if (!tag?.builtIn) {
			context.report({
				location: rangeFromNode(declarationIdentifier, context.operation),
				message: `'${definition.tagName}' has not been registered on HTMLElementTagNameMap`,
				fix: () => {
					return {
						message: `Register '${definition.tagName}' on HTMLElementTagNameMap`,
						actions: [
							{
								kind: 'extendGlobalDeclaration',
								file: context.file,
								name: 'HTMLElementTagNameMap',
								newMembers: [
									`"${definition.tagName}": ${context.operation.text(declarationIdentifier)}`,
								],
							},
						],
					};
				},
			});
		}
	},
};

export default rule;
