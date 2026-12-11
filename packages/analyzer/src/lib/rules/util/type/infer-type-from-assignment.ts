import type { CompilerType, LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttrAssignment } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';

import { HtmlNodeAttrAssignmentKind } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../../../analyze/types/html-node/html-node-attr-types.js';

export function inferTypeFromAssignment(
	assignment: HtmlNodeAttrAssignment,
	operation: LitCompilerOperation,
): CompilerType {
	switch (assignment.kind) {
		case HtmlNodeAttrAssignmentKind.STRING:
			return operation.typeFromSpec({ kind: 'literal', value: assignment.value });
		case HtmlNodeAttrAssignmentKind.BOOLEAN:
			return operation.typeFromSpec({ kind: 'literal', value: true });
		case HtmlNodeAttrAssignmentKind.ELEMENT_EXPRESSION:
		case HtmlNodeAttrAssignmentKind.EXPRESSION:
			return operation.typeAt(operation.nodeAt(assignment.expression)!);
		case HtmlNodeAttrAssignmentKind.MIXED: {
			if (assignment.htmlAttr.kind === HtmlNodeAttrKind.EVENT_LISTENER) {
				for (const value of assignment.values) {
					if (typeof value !== 'string') {
						return operation.typeAt(operation.nodeAt(value)!);
					}
				}
			}
			return operation.typeFromSpec({ kind: 'string' });
		}
	}
}
