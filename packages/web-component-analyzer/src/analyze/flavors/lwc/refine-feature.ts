import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentFeatureBase } from '../../types/features/component-feature.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { ComponentMethod } from '../../types/features/component-method.js';
import type { AnalyzerFlavor } from '../analyzer-flavor.js';

import { getDecorators } from '../../util/ast-util.js';
import { resolveLocation } from '../../util/compiler-util.js';
import { getLwcComponent } from './utils.js';

// In LWC, the public properties & methods must be tagged with @api
// everything else becomes protected and not accessible externally
function hasApiDecorator(node: CompilerNode | undefined, context: AnalyzerVisitContext) {
	if (!node) {
		return false;
	}

	const { compiler } = context;

	for (const decorator of getDecorators(node, context)) {
		const expression = compiler.node(decorator, 'expression')!;

		// We find the first decorator calling specific identifier name (found in LWC_PROPERTY_DECORATOR_KINDS)
		if (compiler.is(expression, 'Identifier')) {
			const identifier = expression;
			const kind = String(compiler.value(identifier, 'text'));
			if (kind === 'api') {
				return true;
			}
		}
	}

	return false;
}

function findClassDeclaration(
	node: CompilerNode | undefined,
	{ compiler }: AnalyzerVisitContext,
): CompilerNode | undefined {
	while (node) {
		if (compiler.is(node, 'ClassDeclaration')) {
			return node;
		}
		node = compiler.parent(node)!;
	}

	return;
}

function isLWCComponent(component: ComponentFeatureBase, context: AnalyzerVisitContext) {
	const compiler = context.compiler;
	const node = findClassDeclaration(
		resolveLocation(component.declaration?.node, compiler),
		context,
	);
	if (node) {
		return !!getLwcComponent(node, context);
	}
	// You can't assume that everything is a LWC component - that will cause huge
	// problems with the refinement rules below that switch default visibility to protected!!
	return false;
}

export const refineFeature: AnalyzerFlavor['refineFeature'] = {
	member: (member: ComponentMember, context: AnalyzerVisitContext): ComponentMember | undefined => {
		const compiler = context.compiler;
		if (isLWCComponent(member, context)) {
			const visibility = hasApiDecorator(resolveLocation(member.node, compiler), context)
				? 'public'
				: 'protected';
			return {
				...member,
				visibility,
			};
		}
		return member;
	},
	method: (method: ComponentMethod, context: AnalyzerVisitContext): ComponentMethod | undefined => {
		const compiler = context.compiler;
		if (isLWCComponent(method, context)) {
			const visibility = hasApiDecorator(resolveLocation(method.node, compiler), context)
				? 'public'
				: 'protected';
			return {
				...method,
				visibility,
			};
		}
		return method;
	},
};
