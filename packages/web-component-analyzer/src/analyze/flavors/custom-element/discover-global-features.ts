import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentEvent } from '../../types/features/component-event.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

/**
 * Discovers global feature defined on "HTMLElementEventMap" or "HTMLElement"
 */
export const discoverGlobalFeatures: AnalyzerFlavor['discoverGlobalFeatures'] = {
	event: (node: CompilerNode, context: AnalyzerVisitContext): ComponentEvent[] | undefined => {
		const { compiler } = context;

		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			['HTMLElementEventMap', 'GlobalEventHandlersEventMap'].includes(
				String(compiler.value(compiler.node(node, 'name')!, 'text')),
			)
		) {
			const events: ComponentEvent[] = [];

			for (const member of compiler.nodes(node, 'members')) {
				if (compiler.is(member, 'PropertySignature')) {
					const name = resolveNodeValue(compiler.node(member, 'name')!, context)?.value;

					if (name != null && typeof name === 'string') {
						events.push({
							node: compiler.location(member),
							jsDoc: getJsDoc(member, compiler),
							name: name,
							type: typeGetter(compiler.location(member)),
						});
					}
				}
			}

			context?.emitContinue?.();

			return events;
		}

		return;
	},
	member: (node: CompilerNode, context: AnalyzerVisitContext): ComponentMember[] | undefined => {
		const { compiler } = context;

		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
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
