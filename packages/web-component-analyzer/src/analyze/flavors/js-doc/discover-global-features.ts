import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentCssPart } from '../../types/features/component-css-part.js';
import type { ComponentCssProperty } from '../../types/features/component-css-property.js';
import type { ComponentEvent } from '../../types/features/component-event.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { ComponentSlot } from '../../types/features/component-slot.js';
import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { discoverFeatures } from './discover-features.js';

export const discoverGlobalFeatures: AnalyzerFlavor['discoverGlobalFeatures'] = {
	csspart: (node: CompilerNode, context: AnalyzerVisitContext): ComponentCssPart[] | undefined => {
		const compiler = context.compiler;
		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
		) {
			return discoverFeatures.csspart?.(node, context);
		}
		return;
	},
	cssproperty: (
		node: CompilerNode,
		context: AnalyzerVisitContext,
	): ComponentCssProperty[] | undefined => {
		const compiler = context.compiler;
		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
		) {
			return discoverFeatures.cssproperty?.(node, context);
		}
		return;
	},
	event: (node: CompilerNode, context: AnalyzerVisitContext): ComponentEvent[] | undefined => {
		const compiler = context.compiler;
		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
		) {
			return discoverFeatures.event?.(node, context);
		}
		return;
	},
	slot: (node: CompilerNode, context: AnalyzerVisitContext): ComponentSlot[] | undefined => {
		const compiler = context.compiler;
		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
		) {
			return discoverFeatures.slot?.(node, context);
		}
		return;
	},
	member: (node: CompilerNode, context: AnalyzerVisitContext): ComponentMember[] | undefined => {
		const compiler = context.compiler;
		if (
			compiler.is(node, 'InterfaceDeclaration') &&
			String(compiler.value(compiler.node(node, 'name')!, 'text')) === 'HTMLElement'
		) {
			return discoverFeatures?.member?.(node, context);
		}
		return;
	},
};
