import type { CompilerOperation } from './compiler-interface.js';
import type { ComponentDeclaration } from './types/component-declaration.js';

import { customElementFlavor } from './flavors/custom-element/custom-element-flavor.js';
import { makeContextFromConfig } from './make-context-from-config.js';
import { analyzeComponentDeclaration } from './stages/analyze-declaration.js';
import { ALL_COMPONENT_FEATURES } from './types/features/component-feature.js';

export function analyzeHTMLElement(compiler: CompilerOperation): ComponentDeclaration | undefined {
	const file = compiler
		.sourceFiles()
		.find((file) => compiler.fileInfo(file).fileName.endsWith('lib.dom.d.ts'));
	if (file == null) {
		return undefined;
	}
	const node = compiler
		.nodes(file, 'statements')
		.find(
			(node) =>
				compiler.is(node, 'InterfaceDeclaration') &&
				compiler.value(compiler.node(node, 'name')!, 'text') === 'HTMLElement',
		);
	return node == null
		? undefined
		: analyzeComponentDeclaration(
				[node],
				makeContextFromConfig(compiler, {
					flavors: [customElementFlavor],
					config: { analyzeDefaultLib: true, features: ALL_COMPONENT_FEATURES },
				}),
			);
}
