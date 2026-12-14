import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';

import { getSymbol } from '../../util/resolve-declarations.js';

export function isLitDecoratorAlias(
	identifier: CompilerNode,
	name: 'property' | 'customElement',
	context: AnalyzerVisitContext,
) {
	const { compiler } = context;
	const symbol = getSymbol(identifier, context);
	if (!symbol || compiler.symbolInfo(symbol).name !== name) {
		return false;
	}
	const declaration = compiler.declarations(symbol)[0];
	return (
		declaration != null &&
		/[/\\]node_modules[/\\](?:@lit[/\\]reactive-element|lit|lit-element)[/\\]/.test(
			compiler.location(declaration).fileName,
		)
	);
}
