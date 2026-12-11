import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentCssPart } from '../../types/features/component-css-part.js';
import type { ComponentCssProperty } from '../../types/features/component-css-property.js';
import type { ComponentEvent } from '../../types/features/component-event.js';
import type {
	ComponentMember,
	ComponentMemberAttribute,
	ComponentMemberProperty,
} from '../../types/features/component-member.js';
import type { ComponentSlot } from '../../types/features/component-slot.js';
import type { FeatureDiscoverVisitMap } from '../analyzer-flavor.js';

import { getNodeSourceFileLang } from '../../util/ast-util.js';
import { specTypeGetter } from '../../util/compiler-util.js';
import { parseJsDocTypeSpec } from '../../util/js-doc-util.js';
import { parseJsDocForNode } from './parse-js-doc-for-node.js';

export const discoverFeatures: Partial<FeatureDiscoverVisitMap<AnalyzerVisitContext>> = {
	csspart: (node: CompilerNode, context: AnalyzerVisitContext): ComponentCssPart[] | undefined => {
		const compiler = context.compiler;
		if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
			return parseJsDocForNode(
				node,
				['csspart'],
				(tagNode, { name, description }) => {
					if (name != null && name.length > 0) {
						return {
							name: name,
							jsDoc: description != null ? { description } : undefined,
						};
					}

					return;
				},
				context,
			);
		}

		return;
	},
	cssproperty: (
		node: CompilerNode,
		context: AnalyzerVisitContext,
	): ComponentCssProperty[] | undefined => {
		const compiler = context.compiler;
		if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
			return parseJsDocForNode(
				node,
				['cssprop', 'cssproperty', 'cssvar', 'cssvariable'],
				(tagNode, { name, description, type, default: def }) => {
					if (name != null && name.length > 0) {
						return {
							name: name,
							jsDoc: description != null ? { description } : undefined,
							typeHint: type || undefined,
							default: def,
						};
					}
					return;
				},
				context,
			);
		}
		return;
	},
	event: (node: CompilerNode, context: AnalyzerVisitContext): ComponentEvent[] | undefined => {
		const compiler = context.compiler;
		if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
			return parseJsDocForNode(
				node,
				['event', 'fires', 'emits'],
				(tagNode, { name, description, type }) => {
					if (name != null && name.length > 0 && tagNode != null) {
						return {
							name: name,
							jsDoc: description != null ? { description } : undefined,
							type: type != null ? specTypeGetter(parseJsDocTypeSpec(type)) : undefined,
							typeHint: type,
							node: tagNode,
						};
					}
					return;
				},
				context,
			);
		}
		return;
	},
	slot: (node: CompilerNode, context: AnalyzerVisitContext): ComponentSlot[] | undefined => {
		const compiler = context.compiler;
		if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
			return parseJsDocForNode(
				node,
				['slot'],
				(tagNode, { name, type, description }) => {
					// Treat "-" as unnamed slot
					if (name === '-') {
						name = undefined;
					}

					// Grab the type from jsdoc and use it to find permitted tag names
					// Example: @slot {"div"|"span"} myslot
					const permittedTagNameType = type == null ? undefined : parseJsDocTypeSpec(type);
					const permittedTagNames: string[] | undefined = (() => {
						if (permittedTagNameType == null) {
							return undefined;
						}

						switch (permittedTagNameType.kind) {
							case 'literal':
								return typeof permittedTagNameType.value === 'string'
									? [permittedTagNameType.value]
									: undefined;
							case 'union':
								return permittedTagNameType.types.flatMap((type) =>
									type.kind === 'literal' && typeof type.value === 'string' ? [type.value] : [],
								);
							default:
								return undefined;
						}
					})();

					return {
						name: name,
						jsDoc: description != null ? { description } : undefined,
						permittedTagNames,
					};
				},
				context,
			);
		}
		return;
	},
	member: (node: CompilerNode, context: AnalyzerVisitContext): ComponentMember[] | undefined => {
		const compiler = context.compiler;
		if (compiler.is(node, 'InterfaceDeclaration') || compiler.is(node, 'ClassDeclaration')) {
			const priority = getNodeSourceFileLang(node, compiler) === 'js' ? 'high' : 'medium';

			const properties = parseJsDocForNode(
				node,
				['prop', 'property'],
				(tagNode, { name, default: def, type, description }) => {
					if (name != null && name.length > 0) {
						return {
							priority,
							kind: 'property',
							propName: name,
							jsDoc: description != null ? { description } : undefined,
							typeHint: type,
							type: specTypeGetter(type ? parseJsDocTypeSpec(type) : { kind: 'any' }),
							node: tagNode,
							default: def,
							visibility: undefined,
							reflect: undefined,
							required: undefined,
							deprecated: undefined,
						} as ComponentMemberProperty;
					}

					return;
				},
				context,
			);

			const attributes = parseJsDocForNode(
				node,
				['attr', 'attribute'],
				(tagNode, { name, default: def, type, description }) => {
					if (name != null && name.length > 0) {
						return {
							priority,
							kind: 'attribute',
							attrName: name,
							jsDoc: description != null ? { description } : undefined,
							type: specTypeGetter(type ? parseJsDocTypeSpec(type) : { kind: 'any' }),
							typeHint: type,
							node: tagNode,
							default: def,
							visibility: undefined,
							reflect: undefined,
							required: undefined,
							deprecated: undefined,
						} as ComponentMemberAttribute;
					}

					return;
				},
				context,
			);

			if (attributes != null || properties != null) {
				return [...(attributes || []), ...(properties || [])];
			}

			return undefined;
		}

		return;
	},
};
