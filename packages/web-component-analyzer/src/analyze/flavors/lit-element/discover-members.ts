import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { LitElementPropertyConfig } from '../../types/features/lit-element-property-config.js';
import type { AnalyzerDeclarationVisitContext } from '../analyzer-flavor.js';

import {
	getMemberVisibilityFromNode,
	getModifiersFromNode,
	getNodeSourceFileLang,
	hasModifier,
} from '../../util/ast-util.js';
import { specTypeGetter, typeGetter, resolveLocation } from '../../util/compiler-util.js';
import { getJsDoc, getJsDocType } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';
import { camelToDashCase, isNamePrivate } from '../../util/text-util.js';
import {
	getLitElementPropertyDecoratorConfig,
	getLitPropertyOptions,
	getLitPropertyType,
} from './parse-lit-property-configuration.js';

/**
 * Parses lit-related declaration members.
 * This is primary by looking at the "@property" decorator and the "static get properties()".
 * @param node
 * @param context
 */
export function discoverMembers(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] | undefined {
	const { compiler } = context;

	// Never pick up members not declared directly on the declaration node being traversed
	if (compiler.parent(node)! !== context.declarationNode) {
		return undefined;
	}

	// static get properties() { return { myProp: {type: String} } }
	if (compiler.is(node, 'GetAccessor') && hasModifier(node, 'StaticKeyword', compiler)) {
		const name = compiler.text(compiler.node(node, 'name')!);
		if (name === 'properties' && compiler.node(node, 'body')! != null) {
			const returnStatement = compiler
				.nodes(compiler.node(node, 'body')!, 'statements')
				.find((node) => compiler.is(node, 'ReturnStatement'));
			if (returnStatement != null) {
				return parseStaticProperties(returnStatement, context);
			}
		}
	}

	// @property({type: String}) myProp = "hello";
	else if (
		compiler.is(node, 'SetAccessor') ||
		compiler.is(node, 'GetAccessor') ||
		compiler.is(node, 'PropertyDeclaration') ||
		compiler.is(node, 'PropertySignature')
	) {
		return parsePropertyDecorator(node, context);
	}

	return;
}

/**
 * Visits a lit property decorator and returns members based on it.
 * @param node
 * @param context
 */
function parsePropertyDecorator(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] | undefined {
	const { compiler } = context;

	// Parse the content of a possible lit "@property" decorator.
	const litConfig = getLitElementPropertyDecoratorConfig(node, context);

	if (litConfig != null) {
		const propName = compiler.text(compiler.node(node, 'name')!);

		// Get the attribute based on the configuration
		const attrName = getLitAttributeName(propName, litConfig, context);

		// Find the default value for this property
		const initializer = compiler.node(node, 'initializer');
		const resolvedDefaultValue =
			initializer != null ? resolveNodeValue(initializer, context) : undefined;
		const def =
			resolvedDefaultValue != null
				? resolvedDefaultValue.value
				: initializer == null
					? undefined
					: compiler.text(initializer);

		// Find our if the property/attribute is required
		//const required = ("initializer" in node && isPropertyRequired(node, context.checker)) || undefined;
		const required = undefined;

		const jsDoc = getJsDoc(node, compiler);

		// Emit a property with "attrName"
		return [
			{
				priority: 'high',
				kind: 'property',
				propName,
				attrName,
				type:
					getNodeSourceFileLang(node, compiler) === 'js' &&
					typeof litConfig.type === 'object' &&
					litConfig.type.kind === 'any'
						? specTypeGetter(litConfig.type)
						: typeGetter(compiler.location(node)),
				node: compiler.location(node),
				default: def,
				required,
				jsDoc,
				meta: litConfig,
				visibility: getMemberVisibilityFromNode(node, compiler),
				reflect: litConfig.reflect ? 'both' : attrName != null ? 'to-property' : undefined,
				modifiers: getModifiersFromNode(node, compiler),
			},
		];
	}

	return undefined;
}

/**
 * Returns if we are in a Polymer context.
 * @param context
 */
function inPolymerFlavorContext(context: AnalyzerDeclarationVisitContext): boolean {
	const compiler = context.compiler;
	const declaration = context.getDeclaration();

	// TODO: find a better way to construct a cache key
	const cacheKey = `isPolymerFlavorContext:${compiler.fileInfo(context.sourceFile).fileName || 'unknown'}`;

	if (context.cache.general.has(cacheKey)) {
		return context.cache.general.get(cacheKey) as boolean;
	}

	let result = false;

	// Use "@polymer" jsdoc tag to indicate that this is polymer context
	if (declaration.jsDoc?.tags?.some((t) => t.tag === 'polymer' || t.tag === 'polymerElement')) {
		result = true;
	}

	// TODO: This only checks the immediate inheritance. Make it recursive to go throught the entire inheritance chain.
	if (
		context
			.getDeclaration()
			.heritageClauses.some((c) =>
				['PolymerElement', 'Polymer.Element'].includes(
					compiler.text(resolveLocation(c.identifier, compiler)!),
				),
			)
	) {
		result = true;
	}

	context.cache.general.set(cacheKey, result);

	return result;
}

/**
 * Returns an attribute name based on a property name and a lit-configuration
 * @param propName
 * @param litConfig
 * @param context
 */
function getLitAttributeName(
	propName: string,
	litConfig: LitElementPropertyConfig,
	context: AnalyzerDeclarationVisitContext,
): string | undefined {
	// Don't emit attribute if the value is specifically "false"
	if (litConfig.attribute === false) {
		return undefined;
	}

	// Get the attribute name either by looking at "{attribute: ...}" or just taking the property name.
	let attrName = typeof litConfig.attribute === 'string' ? litConfig.attribute : propName;

	if (inPolymerFlavorContext(context)) {
		// From the documentation: https://polymer-library.polymer-project.org/3.0/docs/devguide/properties#attribute-reflection
		attrName = camelToDashCase(attrName).toLowerCase();
	}

	return attrName;
}

/**
 * Visits static properties
 * static get properties() { return { myProp: {type: String, attribute: "my-attr"} } }
 * @param returnStatement
 * @param context
 */
function parseStaticProperties(
	returnStatement: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] {
	const { compiler } = context;

	const memberResults: ComponentMember[] = [];

	if (
		compiler.node(returnStatement, 'expression')! != null &&
		compiler.is(compiler.node(returnStatement, 'expression')!, 'ObjectLiteralExpression')
	) {
		// Each property in the object literal expression corresponds to a class field.
		for (const propNode of compiler.nodes(
			compiler.node(returnStatement, 'expression')!,
			'properties',
		)) {
			// Get propName
			const propName =
				compiler.node(propNode, 'name')! != null &&
				compiler.is(compiler.node(propNode, 'name')!, 'Identifier')
					? String(compiler.value(compiler.node(propNode, 'name')!, 'text'))
					: undefined;
			if (propName == null) {
				continue;
			}

			// Parse the lit property config for this property
			// Treat non-object-literal-expressions like the "type" (to support Polymer specific syntax)
			let litConfig: LitElementPropertyConfig = {};
			if (compiler.is(propNode, 'PropertyAssignment')) {
				if (
					inPolymerFlavorContext(context) &&
					!compiler.is(compiler.node(propNode, 'initializer')!, 'ObjectLiteralExpression')
				) {
					litConfig = {
						type: getLitPropertyType(compiler, compiler.node(propNode, 'initializer')!),
					};
				} else {
					const resolved = resolveNodeValue(compiler.node(propNode, 'initializer')!, context);

					if (resolved) {
						litConfig = getLitPropertyOptions(resolved.node, resolved.value, context, litConfig);
					}
				}
			}

			// Get attrName based on the litConfig
			const attrName = getLitAttributeName(propName, litConfig, context);

			// Get more metadata
			const jsDoc = getJsDoc(propNode, compiler);

			const emitAttribute = litConfig.attribute !== false;

			// Emit either the attribute or the property
			memberResults.push({
				priority: 'high',
				kind: 'property',
				type: specTypeGetter(
					(jsDoc && getJsDocType(jsDoc)) ||
						(typeof litConfig.type === 'object' && litConfig.type) || { kind: 'any' },
				),
				propName: propName,
				attrName: emitAttribute ? attrName : undefined,
				jsDoc,
				node: compiler.location(propNode),
				meta: litConfig,
				default: litConfig.default,
				reflect: litConfig.reflect ? 'both' : attrName != null ? 'to-property' : undefined,
				visibility: isNamePrivate(propName) ? 'private' : undefined,
			});
		}
	}

	return memberResults;
}
