import type { CompilerOperation, CompilerNode } from '../compiler-interface.js';
import type { ModifierKind } from '../types/modifier-kind.js';
import type { VisibilityKind } from '../types/visibility-kind.js';

import { forEachChild } from './compiler-util.js';
import { resolveNodeValue } from './resolve-node-value.js';
import { isNamePrivate } from './text-util.js';

export interface AstContext {
	compiler: CompilerOperation;
}

/**
 * Returns a set of modifiers on a node
 * @param node
 * @param compiler
 */
export function getModifiersFromNode(
	node: CompilerNode,
	compiler: CompilerOperation,
): Set<ModifierKind> | undefined {
	const modifiers: Set<ModifierKind> = new Set();

	if (hasModifier(node, 'ReadonlyKeyword', compiler)) {
		modifiers.add('readonly');
	}

	if (hasModifier(node, 'StaticKeyword', compiler)) {
		modifiers.add('static');
	}

	if (compiler.is(node, 'GetAccessor')) {
		modifiers.add('readonly');
	}

	return modifiers.size > 0 ? modifiers : undefined;
}

/**
 * Returns if a node has a specific modifier.
 * @param node
 * @param modifierKind
 */
export function hasModifier(
	node: CompilerNode,
	modifierKind: string,
	compiler: CompilerOperation,
): boolean {
	return compiler.modifiers(node).includes(modifierKind.replace(/Keyword$/, ''));
}

/**
 * Returns the visibility of a node
 */
export function getMemberVisibilityFromNode(
	node: CompilerNode,
	compiler: CompilerOperation,
): VisibilityKind | undefined {
	// Has a private '#' Identifier
	const isTrulyPrivate =
		compiler.node(node, 'name') != null &&
		compiler.is(compiler.node(node, 'name')!, 'PrivateIdentifier');

	// Name starts with an underscore `_`
	const hasPrivateName =
		compiler.node(node, 'name') != null &&
		compiler.is(compiler.node(node, 'name')!, 'Identifier') &&
		isNamePrivate(String(compiler.value(compiler.node(node, 'name')!, 'text')));

	if (hasModifier(node, 'PrivateKeyword', compiler) || isTrulyPrivate || hasPrivateName) {
		return 'private';
	} else if (hasModifier(node, 'ProtectedKeyword', compiler)) {
		return 'protected';
	} else if (getNodeSourceFileLang(node, compiler) === 'ts') {
		// Only return "public" in typescript land
		return 'public';
	}

	return undefined;
}

/**
 * Returns all keys and corresponding interface/class declarations for keys in an interface.
 * @param interfaceDeclaration
 * @param context
 */
export function getInterfaceKeys(
	interfaceDeclaration: CompilerNode,
	context: AstContext,
): { key: string; keyNode: CompilerNode; identifier?: CompilerNode; declaration?: CompilerNode }[] {
	const extensions: {
		key: string;
		keyNode: CompilerNode;
		identifier?: CompilerNode;
		declaration?: CompilerNode;
	}[] = [];

	const { compiler } = context;

	for (const member of compiler.nodes(interfaceDeclaration, 'members')) {
		// { "my-button": MyButton; }
		if (compiler.is(member, 'PropertySignature') && compiler.node(member, 'type')! != null) {
			const resolvedKey = resolveNodeValue(compiler.node(member, 'name')!, context);
			if (resolvedKey == null) {
				continue;
			}

			let keyNode = resolvedKey.node;
			let identifier: CompilerNode | undefined;
			let declaration: CompilerNode | undefined;
			if (compiler.is(compiler.node(member, 'type')!, 'TypeReferenceNode')) {
				// { ____: MyButton; } or { ____: namespace.MyButton; }
				identifier = compiler.node(compiler.node(member, 'type')!, 'typeName')!;
				if (compiler.is(compiler.node(member, 'name')!, 'ComputedPropertyName')) {
					// e.g. [MyButton.TAG] : MyButton -> use initial member name node instead of resolved node
					keyNode = compiler.node(compiler.node(member, 'name')!, 'expression')!;
				}
			} else if (compiler.is(compiler.node(member, 'type')!, 'TypeLiteralNode')) {
				identifier = undefined;
				declaration = compiler.node(member, 'type')!;
			} else {
				continue;
			}

			if (declaration != null || identifier != null) {
				extensions.push({ key: String(resolvedKey.value), keyNode, declaration, identifier });
			}
		}
	}

	return extensions;
}

// noinspection JSUnusedGlobalSymbols
export function isPropertyRequired(property: CompilerNode, compiler: CompilerOperation): boolean {
	const type = compiler.typeAt(property);

	// Properties in external modules don't have initializers, so we cannot infer if the property is required or not
	if (isNodeInDeclarationFile(property, compiler)) {
		return false;
	}

	if (compiler.is(property, 'PropertySignature')) {
		return false;
	}

	// The property cannot be required if it has an initializer.
	if (compiler.node(property, 'initializer')! != null) {
		return false;
	}

	// Take "myProp?: string" into account
	if (compiler.node(property, 'questionToken')! != null) {
		return false;
	}

	// "any" or "unknown" should never be required
	if (['any', 'unknown'].includes(compiler.typeInfo(type).kind)) {
		return false;
	}

	// Return "not required" if the property doesn't have an initializer and no type node.
	// In this case the type could be determined by the jsdoc @type tag but cannot be "null" union if "strictNullCheck" is false.
	if (compiler.node(property, 'type')! == null) {
		return false;
	}

	return ![type, ...compiler.constituents(type)].some((type) =>
		['undefined', 'null'].includes(compiler.typeInfo(type).kind),
	);
}

/**
 * Find a node recursively walking down the children of the tree. Depth first search.
 * @param node
 * @param test
 */
export function findChild<T extends CompilerNode = CompilerNode>(
	node: CompilerNode | undefined,
	test: (node: CompilerNode) => boolean,
	compiler: CompilerOperation,
): T | undefined {
	if (!node) {
		return;
	}
	if (test(node)) {
		return node as T;
	}
	return forEachChild(node, compiler, (child) => findChild(child, test, compiler));
}

/**
 * Find multiple children by walking down the children of the tree. Depth first search.
 * @param node
 * @param test
 * @param emit
 */
export function findChildren<T extends CompilerNode = CompilerNode>(
	node: CompilerNode | undefined,
	test: (node: CompilerNode) => boolean,
	emit: (node: T) => void,
	compiler: CompilerOperation,
): void {
	if (!node) {
		return;
	}
	if (test(node)) {
		emit(node as T);
	}
	forEachChild(node, compiler, (child) => findChildren(child, test, emit, compiler));
}

/**
 * Returns the language of the node's source file
 * @param node
 */
export function getNodeSourceFileLang(
	node: CompilerNode,
	compiler: CompilerOperation,
): 'js' | 'ts' {
	return compiler.fileInfo(compiler.file(node)).fileName.endsWith('ts') ? 'ts' : 'js';
}

/**
 * Returns if a node is in a declaration file
 * @param node
 */
function isNodeInDeclarationFile(node: CompilerNode, compiler: CompilerOperation): boolean {
	return compiler.fileInfo(compiler.file(node)).isDeclarationFile;
}

/**
 * Returns the leading comment for a given node
 * @param node
 * @param compiler
 */
export function getLeadingCommentForNode(
	node: CompilerNode,
	compiler: CompilerOperation,
): string | undefined {
	const sourceFileText = compiler.fileInfo(compiler.file(node)).text;

	const leadingComments = compiler.leadingComments(sourceFileText, compiler.fullStart(node));

	if (leadingComments != null && leadingComments.length > 0) {
		return sourceFileText.substring(leadingComments[0].start, leadingComments[0].end);
	}

	return undefined;
}

/**
 * Returns all decorators in either the node's `decorators` or `modifiers`.
 * @param node
 * @param context
 */
export function getDecorators(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): ReadonlyArray<CompilerNode> {
	const { compiler } = context;

	return compiler.decorators(node);
}
