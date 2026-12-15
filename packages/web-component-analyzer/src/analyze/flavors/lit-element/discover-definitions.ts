import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getDecorators } from '../../util/ast-util.js';
import { getNodeIdentifier } from '../../util/resolve-declarations.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';
import { isLitDecoratorAlias } from './decorator-alias.js';

/**
 * Visits lit-element related definitions.
 * Specifically it finds the usage of the @customElement decorator.
 * @param node
 * @param context
 */
export function discoverDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	const { compiler } = context;

	if (!compiler.is(node, 'ClassDeclaration')) {
		return;
	}
	for (const decorator of getDecorators(node, context)) {
		const call = compiler.node(decorator, 'expression')!;
		if (!compiler.is(call, 'CallExpression')) {
			continue;
		}
		const id = compiler.node(call, 'expression')!;
		if (
			!compiler.is(id, 'Identifier') ||
			(compiler.value(id, 'escapedText') !== 'customElement' &&
				!isLitDecoratorAlias(id, 'customElement', context))
		) {
			continue;
		}
		const tag = resolveNodeValue(compiler.nodes(call, 'arguments')[0], { compiler, strict: true });
		if (typeof tag?.value === 'string') {
			return [
				{
					tagName: tag.value,
					isRegistration: true,
					tagNameNode: tag.node,
					identifierNode: getNodeIdentifier(node, context),
				},
			];
		}
		context.cache.hasUnresolvedDefinitions = true;
	}
	return;
}
