import type { CompilerNode, LitCompilerOperation } from '../../compiler-interface.js';

import { findParent, getNodeAtPosition } from '../../util/ast-util.js';

export function findTaggedTemplates(
	file: CompilerNode,
	tags: string[],
	operation: LitCompilerOperation,
): CompilerNode[];

export function findTaggedTemplates(
	file: CompilerNode,
	tags: string[],
	operation: LitCompilerOperation,
	position: number,
): CompilerNode | undefined;

export function findTaggedTemplates(
	file: CompilerNode,
	tags: string[],
	operation: LitCompilerOperation,
	position?: number,
): CompilerNode[] | CompilerNode | undefined {
	if (position != null) {
		const node = findParent(
			getNodeAtPosition(file, position, operation),
			(node) => operation.is(node, 'TaggedTemplateExpression'),
			operation,
		);
		return node != null && tags.includes(operation.text(operation.node(node, 'tag')!))
			? node
			: undefined;
	}
	const result: CompilerNode[] = [];
	visitTaggedTemplateNodes(
		file,
		{
			shouldCheckTemplateTag: (tag) => tags.includes(tag),
			emitTaggedTemplateNode: (node) => {
				result.push(node);
			},
		},
		operation,
	);
	return result;
}

interface TaggedTemplateVisitContext {
	emitTaggedTemplateNode(node: CompilerNode): void;
	shouldCheckTemplateTag(tag: string): boolean;
}

function visitTaggedTemplateNodes(
	node: CompilerNode,
	context: TaggedTemplateVisitContext,
	operation: LitCompilerOperation,
): void {
	const visit = (node: CompilerNode): boolean => {
		if (
			operation.is(node, 'TaggedTemplateExpression') &&
			context.shouldCheckTemplateTag(operation.text(operation.node(node, 'tag')!))
		) {
			context.emitTaggedTemplateNode(node);
		}
		return false;
	};
	if (operation.visitNodes != null) {
		operation.visitNodes(node, ['TaggedTemplateExpression'], visit);
	} else {
		visit(node);
		for (const child of operation.children(node)) {
			visitTaggedTemplateNodes(child, context, operation);
		}
	}
}
