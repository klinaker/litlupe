import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

/**
 * Discovers members declared on "IntrinsicAttributes"
 */
export const discoverGlobalFeatures: AnalyzerFlavor['discoverGlobalFeatures'] = {
	member: (node: CompilerNode, context: AnalyzerVisitContext): ComponentMember[] | undefined => {
		const { compiler } = context;

		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'IntrinsicAttributes'
		) {
			const members: ComponentMember[] = [];

			for (const member of compiler.nodes(node, 'members')) {
				if (compiler.is(member, 'PropertySignature')) {
					const name = resolveNodeValue(compiler.node(member, 'name')!, context)?.value;

					if (name != null && typeof name === 'string') {
						members.push({
							priority: 'medium',
							node: compiler.location(member),
							jsDoc: getJsDoc(member, compiler),
							kind: 'property',
							propName: name,
							attrName: name,
							type: typeGetter(compiler.location(member)),
						});
					}
				}
			}

			context?.emitContinue?.();

			return members;
		}

		return;
	},
};
