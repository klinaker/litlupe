import { resolveLocation } from '@litlupe/web-component-analyzer';

import type { CompilerNode } from '../analyze/compiler-interface.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { isValidAttributeName } from '../analyze/util/is-valid-name.js';
import { rangeFromNode } from '../analyze/util/range-util.js';

const rule: RuleModule = {
	id: 'no-invalid-attribute-name',
	meta: {
		priority: 'low',
	},
	visitComponentMember(member, context) {
		// Check if the tag name is invalid
		let attrName: undefined | string;
		let attrNameNode: undefined | CompilerNode;

		if (member.kind === 'attribute') {
			attrName = member.attrName;
			attrNameNode = resolveLocation(member.node, context.operation);
		} else if (typeof member.meta?.attribute === 'string') {
			attrName = member.meta.attribute;
			attrNameNode = resolveLocation(member.meta.node?.attribute || member.node, context.operation);
		}

		if (
			attrName != null &&
			attrNameNode != null &&
			context.operation.location(attrNameNode).fileName === context.file.fileName &&
			!isValidAttributeName(attrName)
		) {
			context.report({
				location: rangeFromNode(attrNameNode, context.operation),
				message: `'${attrName}' is not a valid attribute name.`,
			});
		}
	},
};

export default rule;
