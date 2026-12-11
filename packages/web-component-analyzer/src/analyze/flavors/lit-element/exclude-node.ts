import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';

import { getNodeName } from '../../util/resolve-declarations.js';

export function excludeNode(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): boolean | undefined {
	const compiler = context.compiler;
	if (context.config.analyzeDependencies) {
		return undefined;
	}

	// Exclude lit element related super classes if "analyzeLib" is false
	const declName = getNodeName(node, context);
	if (declName != null) {
		return declName === 'LitElement' || declName === 'UpdatingElement';
	} else {
		const fileName = compiler.fileInfo(compiler.file(node)).fileName;

		return fileName.includes('/lit-element.') || fileName.endsWith('/updating-element.');
	}
}
