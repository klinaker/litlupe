import type { CompilerSymbol, CompilerOperation, CompilerNode } from '../compiler-interface.js';

/**
 * Returns if the symbol has "alias" flag
 * @param symbol
 * @param compiler
 */
function isAliasSymbol(symbol: CompilerSymbol, compiler: CompilerOperation): boolean {
	return compiler.symbolInfo(symbol).isAlias;
}

/**
 * Returns the symbol of a node.
 * This function follows aliased symbols.
 * @param node
 * @param context
 */
export function getSymbol(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): CompilerSymbol | undefined {
	if (node == null) {
		return undefined;
	}
	const { compiler } = context;

	// Get the symbol
	let symbol = compiler.symbolAt(node);

	if (symbol == null) {
		const identifier = getNodeIdentifier(node, context);
		symbol = identifier != null ? compiler.symbolAt(identifier) : undefined;
	}

	// Resolve aliased symbols
	if (symbol != null && isAliasSymbol(symbol, compiler)) {
		symbol = compiler.aliasedSymbol(symbol);
		if (symbol == null) {
			return undefined;
		}
	}

	return symbol;
}

/**
 * Resolves the declarations of a symbol. A valueDeclaration is always the first entry in the array
 * @param symbol
 */
export function resolveSymbolDeclarations(
	symbol: CompilerSymbol,
	compiler: CompilerOperation,
): readonly CompilerNode[] {
	// Filters all declarations
	const valueDeclaration = compiler.declarations(symbol)[0];
	const declarations = compiler.declarations(symbol) || [];

	if (valueDeclaration == null) {
		return declarations;
	} else {
		// Make sure that "valueDeclaration" is always the first entry
		return [valueDeclaration, ...declarations.filter((decl) => decl !== valueDeclaration)];
	}
}

/**
 * Resolve a declaration by trying to find the real value by following assignments.
 * @param node
 * @param context
 */
export function resolveDeclarationsDeep(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): CompilerNode[] {
	const compiler = context.compiler;
	const declarations: CompilerNode[] = [];
	const allDeclarations = resolveDeclarations(node, context);

	for (const declaration of allDeclarations) {
		if (
			compiler.is(declaration, 'VariableDeclaration') &&
			compiler.node(declaration, 'initializer')! != null &&
			compiler.is(compiler.node(declaration, 'initializer')!, 'Identifier')
		) {
			declarations.push(
				...resolveDeclarationsDeep(compiler.node(declaration, 'initializer')!, context),
			);
		} else if (
			compiler.is(declaration, 'TypeAliasDeclaration') &&
			compiler.node(declaration, 'type')! != null &&
			compiler.is(compiler.node(declaration, 'type')!, 'Identifier')
		) {
			declarations.push(...resolveDeclarationsDeep(compiler.node(declaration, 'type')!, context));
		} else {
			declarations.push(declaration);
		}
	}

	return declarations;
}

/**
 * Resolves all relevant declarations of a specific node.
 * @param node
 * @param context
 */
export function resolveDeclarations(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): CompilerNode[] {
	const compiler = context.compiler;
	if (node == null) {
		return [];
	}

	const symbol = getSymbol(node, context);
	if (symbol == null) {
		return [];
	}

	return [...resolveSymbolDeclarations(symbol, compiler)];
}

/**
 * Returns the declaration name of a given node if possible.
 * @param node
 * @param context
 */
export function getNodeName(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): string | undefined {
	const compiler = context.compiler;
	const identifier = getNodeIdentifier(node, context);
	return identifier == null ? undefined : compiler.text(identifier);
}

/**
 * Returns the declaration name of a given node if possible.
 * @param node
 * @param context
 */
export function getNodeIdentifier(
	node: CompilerNode,
	context: { compiler: CompilerOperation },
): CompilerNode | undefined {
	const compiler = context.compiler;
	if (compiler.is(node, 'Identifier')) {
		return node;
	} else if (
		(compiler.is(node, 'ClassLike') ||
			compiler.is(node, 'InterfaceDeclaration') ||
			compiler.is(node, 'VariableDeclaration') ||
			compiler.is(node, 'MethodDeclaration') ||
			compiler.is(node, 'PropertyDeclaration') ||
			compiler.is(node, 'FunctionDeclaration')) &&
		compiler.node(node, 'name')! != null &&
		compiler.is(compiler.node(node, 'name')!, 'Identifier')
	) {
		return compiler.node(node, 'name')!;
	}

	return undefined;
}
