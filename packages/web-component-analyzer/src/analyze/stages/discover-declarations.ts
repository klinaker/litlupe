import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';
import type { CompilerNode } from '../compiler-interface.js';
import type { ComponentDeclaration } from '../types/component-declaration.js';

import { resolveSymbolDeclarations } from '../util/resolve-declarations.js';
import { analyzeComponentDeclaration } from './analyze-declaration.js';

/**
 * Visits the source file and finds all component definitions using flavors
 * @param sourceFile
 * @param context
 */
export function discoverDeclarations(
	sourceFile: CompilerNode,
	context: AnalyzerVisitContext,
): ComponentDeclaration[] {
	const compiler = context.compiler;
	const declarations: ComponentDeclaration[] = [];

	const symbol = compiler.symbolAt(sourceFile);
	if (symbol != null) {
		// Get all exports in the source file
		const exports = compiler.exports(symbol);

		// Find all class declarations in the source file
		for (const symbol of exports) {
			const node = compiler.declarations(symbol)[0];

			if (node != null) {
				if (
					compiler.is(
						node,
						'ClassDeclaration',
					) /* || context.compiler.isInterfaceDeclaration(node)*/
				) {
					const nodes = [...resolveSymbolDeclarations(symbol, compiler)];
					const decl = analyzeComponentDeclaration(nodes, context);
					if (decl != null) {
						declarations.push(decl);
					}
				}
			}
		}
	}

	return declarations;
}
