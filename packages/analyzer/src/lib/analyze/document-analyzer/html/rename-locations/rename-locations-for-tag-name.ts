import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNode } from '../../../types/html-node/html-node-types.js';
import type { LitRenameLocation } from '../../../types/lit-rename-location.js';

import { HtmlDocument } from '../../../parse/document/text-document/html-document/html-document.js';
import { findChild } from '../../../util/ast-util.js';
import { iterableFirst } from '../../../util/iterable-util.js';
import { documentRangeToSFRange, makeSourceFileRange } from '../../../util/range-util.js';

export function renameLocationsForTagName(
	tagName: string,
	context: LitLupeContext,
): LitRenameLocation[] {
	const locations: LitRenameLocation[] = [];
	const operation = context.operation;

	for (const sourceFile of operation.sourceFiles()) {
		const documents = context.documentStore.getDocumentsInFile(
			operation.location(sourceFile).fileName,
			context.config,
			operation,
		);

		for (const document of documents) {
			if (document instanceof HtmlDocument) {
				document.rootNodes.forEach((rootNode) =>
					visitHtmlNode(rootNode, {
						document,
						tagName,
						emitRenameLocation(location: LitRenameLocation): void {
							locations.push(location);
						},
					}),
				);
			}
		}
	}

	const definition = context.definitionStore.getDefinitionForTagName(tagName);
	if (definition != null) {
		// TODO
		const definitionNode =
			iterableFirst(definition.tagNameNodes) == null
				? undefined
				: operation.nodeAt(iterableFirst(definition.tagNameNodes)!);

		if (definitionNode != null) {
			const fileName = operation.location(definitionNode).fileName;

			if (operation.is(definitionNode, 'CallLikeExpression')) {
				const stringLiteralNode = findChild(
					definitionNode,
					(child) =>
						operation.is(child, 'StringLiteralLike') && operation.value(child, 'text') === tagName,
					operation,
				);

				if (stringLiteralNode != null) {
					locations.push({
						fileName,
						range: makeSourceFileRange({
							start: operation.start(stringLiteralNode) + 1,
							end: operation.end(stringLiteralNode) - 1,
						}),
					});
				}
			} else if (operation.is(definitionNode, 'JSDocTag')) {
				const jsDocTagNode = definitionNode;
				const comment = operation.value(jsDocTagNode, 'comment');

				if (typeof comment === 'string') {
					const start = operation.end(operation.node(jsDocTagNode, 'tagName')!) + 1;

					locations.push({
						fileName,
						range: makeSourceFileRange({ start, end: start + comment.length }),
					});
				}
			} else if (operation.is(definitionNode, 'InterfaceDeclaration')) {
				const stringLiteralNode = findChild(
					definitionNode,
					(child) =>
						operation.is(child, 'StringLiteralLike') && operation.value(child, 'text') === tagName,
					operation,
				);

				if (stringLiteralNode != null) {
					locations.push({
						fileName,
						range: makeSourceFileRange({
							start: operation.start(stringLiteralNode) + 1,
							end: operation.end(stringLiteralNode) - 1,
						}),
					});
				}
			}
		}
	}

	return locations;
}

interface VisitHtmlNodeContext {
	document: HtmlDocument;
	tagName: string;
	emitRenameLocation(location: LitRenameLocation): void;
}

function visitHtmlNode(node: HtmlNode, context: VisitHtmlNodeContext) {
	if (node.tagName === context.tagName) {
		context.emitRenameLocation({
			range: documentRangeToSFRange(context.document, node.location.name),
			fileName: context.document.virtualDocument.fileName,
		});

		if (node.location.endTag != null) {
			const { start, end } = node.location.endTag;
			context.emitRenameLocation({
				range: documentRangeToSFRange(context.document, { start: start + 2, end: end - 1 }),
				fileName: context.document.virtualDocument.fileName,
			});
		}
	}

	node.children.forEach((childNode) => visitHtmlNode(childNode, context));
}
