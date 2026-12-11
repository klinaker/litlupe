import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentMember } from '../../types/features/component-member.js';
import type { AnalyzerDeclarationVisitContext } from '../analyzer-flavor.js';

import { getMemberVisibilityFromNode, getModifiersFromNode } from '../../util/ast-util.js';
import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';
import { camelToDashCase } from '../../util/text-util.js';
import { hasLwcApiPropertyDecorator } from './utils.js';

/**
 * Parses LWC related declaration members.
 * This is primary by looking at the "@api" decorator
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
	// @api myProp = "hello";
	if (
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
 * Visits a LWC property decorator and returns members based on it.
 * @param node
 * @param context
 */
function parsePropertyDecorator(
	node: CompilerNode,
	context: AnalyzerDeclarationVisitContext,
): ComponentMember[] | undefined {
	const { compiler } = context;

	// Parse the content of a possible lit "@api" decorator.
	const lwcApi = hasLwcApiPropertyDecorator(node, context);

	if (lwcApi) {
		const propName = compiler.text(compiler.node(node, 'name')!);

		// In LWC, the attribute name is deduced from the property name
		// There is currently no way to for it to a different value
		const attrName = lwcAttrName(propName);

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

		// Find if the property/attribute is required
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
				type: typeGetter(compiler.location(node)),
				node: compiler.location(node),
				default: def,
				required,
				jsDoc,
				visibility: getMemberVisibilityFromNode(node, compiler),
				reflect: undefined,
				modifiers: getModifiersFromNode(node, compiler),
			},
		];
	}

	return undefined;
}

const HTMLAttrs: { [name: string]: string } = {
	accessKey: 'accesskey',
	bgColor: 'bgcolor',
	colSpan: 'colspan',
	contentEditable: 'contenteditable',
	crossOrigin: 'crossorigin',
	dateTime: 'datetime',
	htmlFor: 'for',
	formAction: 'formaction',
	isMap: 'ismap',
	maxLength: 'maxlength',
	minLength: 'minlength',
	noValidate: 'novalidate',
	readOnly: 'readonly',
	rowSpan: 'rowspan',
	tabIndex: 'tabindex',
	useMap: 'usemap',
};

// LWC attribute names
// https://lwc.dev/guide/javascript#html-attribute-names
function lwcAttrName(propName: string) {
	// Look for a global HTML name
	const htmlAttr: string = HTMLAttrs[propName];
	if (htmlAttr) {
		return htmlAttr;
	}
	// Calculate the attribute name from the property
	return camelToDashCase(propName).toLowerCase();
}
