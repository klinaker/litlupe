import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../../flavors/analyzer-flavor.js';

import { forEachChild } from '../../util/compiler-util.js';
import { executeFunctionsUntilMatch } from '../../util/execute-functions-until-match.js';

/**
 * Uses flavors to visit definitions
 * @param node
 * @param context
 * @param emit
 */
export function visitDefinitions(
	node: CompilerNode,
	context: AnalyzerVisitContext,
	emit: (results: DefinitionNodeResult[]) => void,
): void {
	const compiler = context.compiler;
	const visit = (node: CompilerNode): boolean => {
		const result = executeFunctionsUntilMatch(
			context.flavors,
			'discoverDefinitions',
			node,
			context,
		);

		if (result != null) {
			emit(result.value);
			return !result.shouldContinue;
		}
		return false;
	};

	const flavors = context.flavors.filter((flavor) => flavor.discoverDefinitions != null);
	if (compiler.visitNodes != null && flavors.every((flavor) => flavor.definitionKinds != null)) {
		compiler.visitNodes(
			node,
			[...new Set(flavors.flatMap((flavor) => flavor.definitionKinds!))],
			visit,
		);
		return;
	}

	const walk = (node: CompilerNode): void => {
		if (visit(node)) {
			return;
		}
		forEachChild(node, compiler, walk);
	};
	walk(node);
}
