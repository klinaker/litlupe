import type { LitElementPropertyConfig, CompilerTypeSpec } from '@litlupe/web-component-analyzer';

import { resolveLocation } from '@litlupe/web-component-analyzer';

import type {
	CompilerNode,
	CompilerType,
	LitCompilerOperation,
} from '../analyze/compiler-interface.js';
import type { RuleModuleContext } from '../analyze/types/rule/rule-module-context.js';
import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { joinArray } from '../analyze/util/array-util.js';
import { lazy } from '../analyze/util/general-util.js';
import { rangeFromNode } from '../analyze/util/range-util.js';

const rule: RuleModule = {
	id: 'no-incompatible-property-type',
	meta: {
		priority: 'low',
	},
	visitComponentMember(member, context) {
		if (member.kind !== 'property' || member.modifiers?.has('static') || member.meta == null) {
			return;
		}

		if ((member.meta.node?.type ?? member.node)?.fileName !== context.file.fileName) {
			return;
		}

		// Grab the type and fallback to "any"
		const type =
			member.type?.(context.operation) ?? context.operation.typeFromSpec({ kind: 'any' });
		const decorator = resolveLocation(member.meta.node?.decorator, context.operation);

		return validateLitPropertyConfig(
			resolveLocation(member.meta.node?.type, context.operation) ||
				(decorator != null && context.operation.is(decorator, 'CallExpression')
					? context.operation.node(decorator, 'expression')
					: undefined) ||
				resolveLocation(member.node, context.operation)!,
			member.meta,
			{
				propName: member.propName,
				simplePropType: type,
			},
			context,
		);
	},
};

/**
 * Returns a string, that can be used in a lit @property decorator for the type key, representing the simple type kind.
 * @param simpleTypeKind
 */
type ConverterKind = 'STRING' | 'NUMBER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT' | 'ANY';

function toLitPropertyTypeString(kind: ConverterKind): string {
	return kind === 'ANY' ? '' : kind[0] + kind.slice(1).toLowerCase();
}

function prepareSimpleAssignabilityTester(type: CompilerType, operation: LitCompilerOperation) {
	const cache = new Map<ConverterKind, boolean>();
	const isAssignableTo = (kind: ConverterKind): boolean => {
		if (!cache.has(kind)) {
			cache.set(
				kind,
				kind === 'ANY'
					? operation.contains(type, 'any')
					: operation.matchesPropertyConverter(
							type,
							toLitPropertyTypeString(kind) as 'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
						),
			);
		}
		return cache.get(kind)!;
	};
	const acceptedTypeKinds = lazy(() =>
		(['STRING', 'NUMBER', 'BOOLEAN', 'ARRAY', 'OBJECT'] as ConverterKind[]).filter(isAssignableTo),
	);
	return { isAssignableTo, acceptedTypeKinds };
}

/**
 * Runs through a lit configuration and validates against the "simplePropType".
 * Emits diagnostics through the context.
 * @param node
 * @param litConfig
 * @param propName
 * @param simplePropType
 * @param context
 */
function validateLitPropertyConfig(
	node: CompilerNode,
	litConfig: LitElementPropertyConfig,
	{ propName, simplePropType }: { propName: string; simplePropType: CompilerType },
	context: RuleModuleContext,
) {
	// Check if "type" is one of the built in default type converter hint
	if (typeof litConfig.type === 'string' && !litConfig.hasConverter) {
		context.report({
			location: rangeFromNode(node, context.operation),
			message: `'${litConfig.type}' is not a valid type for the default converter.`,
			fixMessage:
				litConfig.attribute !== false
					? "Have you considered '{attribute: false}' instead?"
					: "Have you considered removing 'type'?",
		});
	}

	// Don't continue if we don't know the property type (eg if we are in a js file)
	// Don't continue if this property has a custom converter (because then we don't know how the value will be converted)
	if (simplePropType == null || litConfig.hasConverter || typeof litConfig.type === 'string') {
		return;
	}

	const { acceptedTypeKinds, isAssignableTo } = prepareSimpleAssignabilityTester(
		simplePropType,
		context.operation,
	);

	// Test the @property type against the actual type if a type has been provided
	if (litConfig.type != null) {
		// Report error if the @property type is not assignable to the actual type
		if (
			!isAssignableTo(litConfig.type.kind.toUpperCase() as ConverterKind) &&
			!isAssignableTo('ANY')
		) {
			// Suggest what to use instead
			if (acceptedTypeKinds().length >= 1) {
				const potentialKindText = joinArray(
					acceptedTypeKinds().map((kind) => `'${toLitPropertyTypeString(kind)}'`),
					', ',
					'or',
				);

				context.report({
					location: rangeFromNode(node, context.operation),
					message: `@property type should be ${potentialKindText} instead of '${toLitPropertyTypeString(litConfig.type.kind.toUpperCase() as ConverterKind)}'`,
				});
			}

			// If no suggesting can be provided, report that they are not assignable
			// The OBJECT @property type is an escape from this error
			else if (litConfig.type.kind !== 'object') {
				context.report({
					location: rangeFromNode(node, context.operation),
					message: `@property type '${context.operation.typeText(context.operation.typeFromSpec(litConfig.type as CompilerTypeSpec))}' is not assignable to the actual type '${context.operation.typeText(simplePropType)}'`,
				});
			}
		}
	}

	// If no type has been specified, suggest what to use as the @property type
	else if (litConfig.attribute !== false && !litConfig.state) {
		// Don't do anything if there are multiple possibilities for a type.
		if (isAssignableTo('ANY')) {
			return;
		}

		// Don't report errors because String conversion is default
		else if (isAssignableTo('STRING')) {
			return;
		}

		// Suggest what to use instead if there are multiple accepted @property types for this property
		else if (acceptedTypeKinds().length > 0) {
			// Suggest types to use and include "{attribute: false}" if the @property type is ARRAY or OBJECT
			const acceptedTypeText = joinArray(
				[
					...acceptedTypeKinds().map((kind) => `'{type: ${toLitPropertyTypeString(kind)}}'`),
					...(isAssignableTo('ARRAY') || isAssignableTo('OBJECT') ? ["'{attribute: false}'"] : []),
				],
				', ',
				'or',
			);

			context.report({
				location: rangeFromNode(node, context.operation),
				message: `Missing ${acceptedTypeText} on @property decorator for '${propName}'`,
			});
		} else {
			context.report({
				location: rangeFromNode(node, context.operation),
				message: `The built in converter doesn't handle the property type '${context.operation.typeText(simplePropType)}'.`,
				fixMessage: `Please add '{attribute: false}' on @property decorator for '${propName}'`,
			});
		}
	}

	// message: `You need to add '{attribute: false}' to @property decorator for '${propName}' because '${toTypeString(simplePropType)}' type is not a primitive`
}

export default rule;
