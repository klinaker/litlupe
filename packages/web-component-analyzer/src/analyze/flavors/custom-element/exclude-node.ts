import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode, CompilerOperation } from '../../compiler-interface.js';

/**
 * Excludes nodes from "lib.dom.d.ts" if analyzeLibDom is false
 * @param node
 * @param context
 */
export function excludeNode(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): boolean | undefined {
	const compiler = context.compiler;
	if (context.config.analyzeDefaultLib) {
		return undefined;
	}

	return isLibDom(node, compiler);
}

function isLibDom(node: CompilerNode, compiler: CompilerOperation) {
	return compiler.fileInfo(compiler.file(node)).fileName.endsWith('lib.dom.d.ts');
}
