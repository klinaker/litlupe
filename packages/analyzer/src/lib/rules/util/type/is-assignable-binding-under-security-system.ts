import type { CompilerType, LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';

/**
 * If the user's security policy overrides normal type checking for this
 * attribute binding, returns a (possibly empty) array of diagnostics.
 *
 * If the security policy does not apply to this binding, then
 */
export function isAssignableBindingUnderSecuritySystem(
	htmlAttr: HtmlNodeAttr,
	{ typeA, typeB }: { typeA: CompilerType; typeB: CompilerType },
	context: RuleModuleContext,
): boolean | undefined {
	const securityPolicy = context.config.securitySystem;
	switch (securityPolicy) {
		case 'off':
			return undefined; // No security checks apply.
		case 'ClosureSafeTypes':
			return checkClosureSecurityAssignability(typeB, htmlAttr, context);
		default: {
			const never: never = securityPolicy;
			context.logger.error(`Unexpected security policy: ${never}`);
			return undefined;
		}
	}
}

interface TagNameToSecurityOverrideMap {
	[tagName: string]: SecurityOverrideMap | undefined;
}

// A map from attribute/property names to an array of type names.
// Assignments to the given attribute must match one of the given types.
interface SecurityOverrideMap {
	[attributeName: string]: string[] | undefined;
}

const closureScopedOverrides: TagNameToSecurityOverrideMap = {
	iframe: {
		src: ['TrustedResourceUrl'],
	},
	a: {
		href: ['TrustedResourceUrl', 'SafeUrl', 'string'],
	},
	img: {
		src: ['TrustedResourceUrl', 'SafeUrl', 'string'],
	},
	script: {
		src: ['TrustedResourceUrl'],
	},
	source: {
		src: ['TrustedResourceUrl', 'SafeUrl'],
	},
};
const closureGlobalOverrides: SecurityOverrideMap = {
	style: ['SafeStyle', 'string'],
};

function checkClosureSecurityAssignability(
	typeB: CompilerType,
	htmlAttr: HtmlNodeAttr,
	context: RuleModuleContext,
): boolean | undefined {
	const scopedOverride = closureScopedOverrides[htmlAttr.htmlNode.tagName];
	const overriddenTypes =
		(scopedOverride && scopedOverride[htmlAttr.name]) || closureGlobalOverrides[htmlAttr.name];
	if (overriddenTypes === undefined) {
		return undefined;
	}
	// `any` is allowed to bind to anything.
	if (context.operation.typeInfo(typeB).kind === 'any') {
		return undefined;
	}
	// Directives are responsible for their own security.
	if (context.operation.isDirective(typeB)) {
		return undefined;
	}

	const typeMatch = matchesAtLeastOneNominalType(overriddenTypes, typeB, context.operation);
	if (typeMatch === false) {
		/*const nominalType: CompilerType = {
			kind: CompilerTypeKind.INTERFACE,
			members: [],
			name: "A security type"
		};*/

		context.report({
			location: rangeFromHtmlNodeAttr(htmlAttr),
			message: `Type '${context.operation.typeText(typeB)}' is not assignable to '${overriddenTypes.join(' | ')}'. This is due to Closure Safe Type enforcement.`,
		});
		return false;
	}

	return true;
}

function normalizeTypeName(typeName: string) {
	// Attempt to take a clutz type name for a goog.module type, which looks like
	// module$contents$goog$html$SafeUrl_SafeUrl and extract the
	// actual type name (SafeUrl in that case)
	const match = typeName.match(/module\$.*_(.*)/);
	if (match == null) {
		return undefined;
	}
	return match[1];
}

function matchesAtLeastOneNominalType(
	typeNames: string[],
	typeB: CompilerType,
	operation: LitCompilerOperation,
): boolean {
	// Check if operation.typeInfo(typeB).name is in typeNames, either before or after normalization.
	const typeBName = operation.typeInfo(typeB).name;
	if (typeBName !== undefined) {
		if (typeNames.includes(typeBName)) {
			return true;
		}
		const normalized = normalizeTypeName(typeBName);
		if (normalized !== undefined && typeNames.includes(normalized)) {
			return true;
		}
	}
	// Otherwise, check for other cases beyond just a simple named type.
	switch (operation.typeInfo(typeB).kind) {
		case 'union':
			return operation
				.constituents(typeB)
				.every((t) => matchesAtLeastOneNominalType(typeNames, t, operation));
		case 'literal':
		case 'string':
			return typeNames.includes('string');

		default:
			return false;
	}
}
