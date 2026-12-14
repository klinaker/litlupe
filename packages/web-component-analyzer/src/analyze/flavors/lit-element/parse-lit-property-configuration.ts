import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode, CompilerOperation } from '../../compiler-interface.js';
import type { CompilerTypeSpec } from '../../compiler-interface.js';
import type { LitElementPropertyConfig } from '../../types/features/lit-element-property-config.js';

import { getDecorators } from '../../util/ast-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';
import { isLitDecoratorAlias } from './decorator-alias.js';

type LitElementPropertyDecoratorKind = 'property' | 'internalProperty' | 'state';

const LIT_ELEMENT_PROPERTY_DECORATOR_KINDS: LitElementPropertyDecoratorKind[] = [
	'property',
	'internalProperty',
	'state',
];

/**
 * Returns a potential lit element property decorator.
 * @param node
 * @param context
 */
function getLitElementPropertyDecorator(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): { expression: CompilerNode; kind: LitElementPropertyDecoratorKind } | undefined {
	const { compiler } = context;

	// Find a decorator with "property" name.
	for (const decorator of getDecorators(node, context)) {
		const expression = compiler.node(decorator, 'expression')!;

		// We find the first decorator calling specific identifier name (found in LIT_ELEMENT_PROPERTY_DECORATOR_KINDS)
		if (
			compiler.is(expression, 'CallExpression') &&
			compiler.is(compiler.node(expression, 'expression')!, 'Identifier')
		) {
			const identifier = compiler.node(expression, 'expression')!;
			const kind = String(compiler.value(identifier, 'text')) as LitElementPropertyDecoratorKind;
			if (LIT_ELEMENT_PROPERTY_DECORATOR_KINDS.includes(kind)) {
				return { expression, kind };
			}
			// A generated @property may reuse a named Lit import under a local alias.
			if (isLitDecoratorAlias(identifier, 'property', context)) {
				return { expression, kind: 'property' };
			}
		}
	}

	return undefined;
}

/**
 * Returns a potential lit property decorator configuration.
 * @param node
 * @param context
 */
export function getLitElementPropertyDecoratorConfig(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): undefined | LitElementPropertyConfig {
	const compiler = context.compiler;
	// Get reference to a possible "@property" decorator.
	const decorator = getLitElementPropertyDecorator(node, context);

	if (decorator != null) {
		// Parse the first argument to the decorator which is the lit-property configuration.
		const configNode = compiler.nodes(decorator.expression, 'arguments')[0];

		// Add decorator to "nodes"
		const config: LitElementPropertyConfig = {
			node: { decorator: compiler.location(decorator.expression) },
		};

		// Apply specific config based on the decorator kind
		switch (decorator.kind) {
			case 'internalProperty':
			case 'state':
				config.attribute = false;
				config.state = true;
				break;
		}

		if (configNode == null) {
			return config;
		}

		const resolved = resolveNodeValue(configNode, context);

		return resolved != null
			? getLitPropertyOptions(resolved.node, resolved.value, context, config)
			: config;
	}

	return undefined;
}

/**
 * Determines if a given object has the specified property, used
 * as a type-guard.
 * @param obj
 * @param key
 */
function hasOwnProperty<T extends string>(obj: object, key: T): obj is { [K in T]: unknown } {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Computes the correct type for a given node for use in lit property
 * configuration.
 * @param compiler
 * @param node
 */
export function getLitPropertyType(
	compiler: CompilerOperation,
	node: CompilerNode,
): CompilerTypeSpec | string {
	const value = compiler.is(node, 'Identifier') ? String(compiler.value(node, 'text')) : undefined;

	switch (value) {
		case 'String':
		case 'StringConstructor':
			return { kind: 'string' };
		case 'Number':
		case 'NumberConstructor':
			return { kind: 'number' };
		case 'Boolean':
		case 'BooleanConstructor':
			return { kind: 'boolean' };
		case 'Array':
		case 'ArrayConstructor':
			return { kind: 'array', element: { kind: 'any' } };
		case 'Object':
		case 'ObjectConstructor':
			return { kind: 'object' };
		default:
			// This is an unknown type, so set the name as a string
			return compiler.text(node);
	}
}

/**
 * Parses an object literal expression and returns a lit property configuration.
 * @param node
 * @param existingConfig
 * @param context
 */
export function getLitPropertyOptions(
	node: CompilerNode,
	object: unknown,
	context: AnalyzerVisitContext,
	existingConfig: LitElementPropertyConfig = {},
): LitElementPropertyConfig {
	const { compiler } = context;
	const result: LitElementPropertyConfig = { ...existingConfig };
	let attributeInitializer: CompilerNode | undefined;
	let typeInitializer: CompilerNode | undefined;

	if (typeof object === 'object' && object !== null && !Array.isArray(object)) {
		if (hasOwnProperty(object, 'converter') && object.converter !== undefined) {
			result.hasConverter = true;
		}

		if (hasOwnProperty(object, 'reflect') && object.reflect !== undefined) {
			result.reflect = object.reflect === true;
		}

		if (hasOwnProperty(object, 'state') && object.state !== undefined) {
			result.state = object.state === true;
		}

		if (hasOwnProperty(object, 'value')) {
			result.default = object.value;
		}

		if (
			hasOwnProperty(object, 'attribute') &&
			(typeof object.attribute === 'boolean' || typeof object.attribute === 'string')
		) {
			result.attribute = object.attribute;

			if (compiler.is(node, 'ObjectLiteralExpression')) {
				const prop = compiler
					.nodes(node, 'properties')
					.find(
						(p): p is CompilerNode =>
							compiler.is(p, 'PropertyAssignment') &&
							compiler.is(compiler.node(p, 'name')!, 'Identifier') &&
							String(compiler.value(compiler.node(p, 'name')!, 'text')) === 'attribute',
					);
				if (prop) {
					attributeInitializer = compiler.node(prop, 'initializer')!;
				}
			}
		}
	}

	if (compiler.is(node, 'ObjectLiteralExpression')) {
		const typeProp = compiler
			.nodes(node, 'properties')
			.find(
				(p): p is CompilerNode =>
					compiler.is(p, 'PropertyAssignment') &&
					compiler.is(compiler.node(p, 'name')!, 'Identifier') &&
					String(compiler.value(compiler.node(p, 'name')!, 'text')) === 'type',
			);

		if (typeProp) {
			typeInitializer = compiler.node(typeProp, 'initializer')!;
			result.type = getLitPropertyType(compiler, compiler.node(typeProp, 'initializer')!);
		}
	}

	return {
		...result,
		node: {
			...result.node,
			attribute: attributeInitializer == null ? undefined : compiler.location(attributeInitializer),
			type: typeInitializer == null ? undefined : compiler.location(typeInitializer),
		},
	};
}
