import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentMethod } from '../../types/features/component-method.js';
import type { AnalyzerDeclarationVisitContext } from '../analyzer-flavor.js';

import { getMemberVisibilityFromNode, hasModifier } from '../../util/ast-util.js';
import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';

/**
 * Discovers methods
 * @param node
 * @param context
 */
export function discoverMethods(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMethod[] | undefined {
	const { compiler } = context;

	// Never pick up method declaration not declared directly on the declaration node being traversed
	if (compiler.parent(node)! !== context.declarationNode) {
		return undefined;
	}

	// class { myMethod () {} }
	if (
		(compiler.is(node, 'MethodDeclaration') || compiler.is(node, 'MethodSignature')) &&
		!hasModifier(node, 'StaticKeyword', compiler)
	) {
		// Outscope static methods for now
		const name = compiler.text(compiler.node(node, 'name')!);

		if (!context.config.analyzeDefaultLib && isHTMLElementMethodName(name)) {
			return undefined;
		}

		// Allow the analyzer to analyze within methods
		context.emitContinue?.();

		return [
			{
				jsDoc: getJsDoc(node, compiler),
				name,
				node: compiler.location(node),
				visibility: getMemberVisibilityFromNode(node, compiler),
				type: typeGetter(compiler.location(node)),
			},
		];
	}

	return undefined;
}

function isHTMLElementMethodName(name: string): boolean {
	return ['attributeChangedCallback', 'connectedCallback', 'disconnectedCallback'].includes(name);
}
