import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type {
	ComponentDeclarationKind,
	ComponentHeritageClause,
	ComponentHeritageClauseKind,
} from '../../types/component-declaration.js';
import type { InheritanceResult } from '../analyzer-flavor.js';

import { findChild, findChildren } from '../../util/ast-util.js';
import { forEachChild } from '../../util/compiler-util.js';
import { resolveDeclarationsDeep } from '../../util/resolve-declarations.js';

/**
 * Discovers inheritance from a node by looking at "extends" and "implements"
 * @param node
 * @param baseContext
 */
export function discoverInheritance(
	node: CompilerNode,
	baseContext: AnalyzerVisitContext,
): InheritanceResult | undefined {
	let declarationKind: ComponentDeclarationKind | undefined = undefined;
	const heritageClauses: (Omit<ComponentHeritageClause, 'identifier'> & {
		identifier: CompilerNode;
	})[] = [];
	const declarationNodes = new Set<CompilerNode>();

	const context: InheritanceAnalyzerVisitContext = {
		...baseContext,
		emitDeclaration: (decl) => declarationNodes.add(decl),
		emitInheritance: (kind, identifier) =>
			heritageClauses.push({ kind, identifier, declaration: undefined }),
		emitDeclarationKind: (kind) => (declarationKind = declarationKind || kind),
		visitedNodes: new Set<CompilerNode>(),
	};

	// Resolve the structure of the node
	resolveStructure(node, context);

	// Reverse heritage clauses because they come out in wrong order
	heritageClauses.reverse();

	return {
		declarationNodes: Array.from(declarationNodes),
		heritageClauses,
		declarationKind,
	};
}

interface InheritanceAnalyzerVisitContext extends AnalyzerVisitContext {
	emitDeclaration: (node: CompilerNode) => void;
	emitDeclarationKind: (kind: ComponentDeclarationKind) => void;
	emitInheritance: (kind: ComponentHeritageClauseKind, identifier: CompilerNode) => void;
	visitedNodes: Set<CompilerNode>;
}

function resolveStructure(node: CompilerNode, context: InheritanceAnalyzerVisitContext) {
	const { compiler } = context;

	if (context.visitedNodes.has(node)) {
		return;
	}

	context.visitedNodes.add(node);

	// Call this function recursively if this node is an identifier
	if (compiler.is(node, 'Identifier')) {
		for (const decl of resolveDeclarationsDeep(node, context)) {
			resolveStructure(decl, context);
		}
	}

	// Emit declaration node if we've found a class of interface
	else if (compiler.is(node, 'ClassLike') || compiler.is(node, 'InterfaceDeclaration')) {
		context.emitDeclarationKind(compiler.is(node, 'ClassLike') ? 'class' : 'interface');
		context.emitDeclaration(node);

		// Resolve inheritance
		for (const heritage of compiler.nodes(node, 'heritageClauses') || []) {
			for (const type of compiler.nodes(heritage, 'types') || []) {
				resolveHeritage(heritage, compiler.node(type, 'expression')!, context);
			}
		}
	}

	// Emit a declaration node if this node is a type literal
	else if (compiler.is(node, 'TypeLiteralNode') || compiler.is(node, 'ObjectLiteralExpression')) {
		context.emitDeclarationKind('interface');
		context.emitDeclaration(node);
	}

	// Emit a mixin if this node is a function
	else if (compiler.is(node, 'FunctionLike') || compiler.is(node, 'CallLikeExpression')) {
		context.emitDeclarationKind('mixin');

		if (
			compiler.is(node, 'FunctionLike') &&
			compiler.fileInfo(compiler.file(node)).isDeclarationFile
		) {
			// Find any identifiers if the node is in a declaration file
			findChildren(
				compiler.node(node, 'type')!,
				(node) => compiler.is(node, 'Identifier'),
				(identifier) => {
					resolveStructure(identifier, context);
				},
				compiler,
			);
		} else {
			// Else find the first class declaration in the block
			// Note that we don't look for a return statement because this would complicate things
			const clzDecl = findChild(node, (node) => compiler.is(node, 'ClassLike'), compiler);
			if (clzDecl != null) {
				resolveStructure(clzDecl, context);
				return;
			}

			// If we didn't find any class declarations, we might be in a function that wraps a mixin
			// Therefore find the return statement and call this method recursively
			const returnNode = findChild(node, (node) => compiler.is(node, 'ReturnStatement'), compiler);
			if (
				returnNode != null &&
				compiler.node(returnNode, 'expression')! != null &&
				compiler.node(returnNode, 'expression')! !== node
			) {
				const returnNodeExp = compiler.node(returnNode, 'expression')!;

				// If a function call is returned, this function call expression is followed, and the arguments are treated as heritage
				//    Example: return MyFirstMixin(MySecondMixin(Base))   -->   MyFirstMixin is followed, and MySecondMixin + Base are inherited
				if (
					compiler.is(returnNodeExp, 'CallExpression') &&
					compiler.node(returnNodeExp, 'expression')! != null
				) {
					for (const arg of compiler.nodes(returnNodeExp, 'arguments')) {
						resolveHeritage(undefined, arg, context);
					}

					resolveStructure(compiler.node(returnNodeExp, 'expression')!, context);
				}

				return;
			}
		}
	} else if (
		compiler.is(node, 'VariableDeclaration') &&
		(compiler.node(node, 'initializer')! != null || compiler.node(node, 'type')! != null)
	) {
		resolveStructure(
			(compiler.node(node, 'initializer')! || compiler.node(node, 'type')!)!,
			context,
		);
	} else if (compiler.is(node, 'IntersectionTypeNode')) {
		emitTypeLiteralsDeclarations(node, context);
	}
}

function resolveHeritage(
	heritage: CompilerNode | ComponentHeritageClauseKind | undefined,
	node: CompilerNode,
	context: InheritanceAnalyzerVisitContext,
): void {
	const { compiler } = context;

	/**
	 * Parse mixins
	 */
	if (compiler.is(node, 'CallExpression')) {
		// Mixins
		const { expression: identifier, arguments: args } = {
			expression: compiler.node(node, 'expression')!,
			arguments: compiler.nodes(node, 'arguments'),
		};

		// Extend classes given to the mixin
		// Example: class MyElement extends MyMixin(MyBase) --> MyBase
		// Example: class MyElement extends MyMixin(MyBase1, MyBase2) --> MyBase1, MyBase2
		for (const arg of args) {
			resolveHeritage(heritage, arg, context);
		}

		// Resolve and traverse the mixin function
		// Example: class MyElement extends MyMixin(MyBase) --> MyMixin
		if (identifier != null && compiler.is(identifier, 'Identifier')) {
			resolveHeritage('mixin', identifier, context);
		}
	} else if (compiler.is(node, 'Identifier')) {
		// Try to handle situation like this, by resolving the variable in between
		//    const Base = ExtraMixin(base);
		//    class MixinClass extends Base { }
		let dontEmitHeritageClause = false;

		// Resolve the declaration of this identifier
		const declarations = resolveDeclarationsDeep(node, context);

		for (const decl of declarations) {
			// If the resolved declaration is a variable declaration assigned to a function, try to follow the assignments.
			//    Example:    const MyBase = MyMixin(Base); return class extends MyBase { ... }
			if (compiler.is(decl, 'VariableDeclaration') && compiler.node(decl, 'initializer')! != null) {
				if (compiler.is(compiler.node(decl, 'initializer')!, 'CallExpression')) {
					let hasDeclaration = false;
					resolveStructure(decl, {
						...context,
						emitInheritance: () => {},
						emitDeclarationKind: () => {},
						emitDeclaration: () => {
							hasDeclaration = true;
						},
					});

					if (!hasDeclaration) {
						resolveHeritage(heritage, compiler.node(decl, 'initializer')!, context);
						dontEmitHeritageClause = true;
					}
				}
			}

			// Don't emit inheritance if it's a parameter, because the parameter
			//    is a subsitution for the actual base class which we have already resolved.
			else if (compiler.is(decl, 'Parameter')) {
				dontEmitHeritageClause = true;
			}
		}

		if (!dontEmitHeritageClause) {
			// This is an "implements" clause if implement keyword is used or if all the resolved declarations are interfaces
			const kind: ComponentHeritageClauseKind =
				heritage != null && typeof heritage === 'string'
					? heritage
					: (heritage == null ? undefined : compiler.value(heritage, 'token')) ===
								'ImplementsKeyword' ||
						  (declarations.length > 0 &&
								!declarations.some((decl) => !compiler.is(decl, 'InterfaceDeclaration')))
						? 'implements'
						: 'extends';

			context.emitInheritance(kind, node);
		}
	}
}

/**
 * Emits "type literals" in the AST. Emits them with "emitDeclaration"
 * @param node
 * @param context
 */
function emitTypeLiteralsDeclarations(
	node: CompilerNode,
	context: InheritanceAnalyzerVisitContext,
) {
	const compiler = context.compiler;
	if (compiler.is(node, 'TypeLiteralNode')) {
		// If we encounter a construct signature, follow the type
		const construct = compiler
			.nodes(node, 'members')
			?.find((member): member is CompilerNode =>
				compiler.is(member, 'ConstructSignatureDeclaration'),
			);
		if (construct != null && compiler.node(construct, 'type')! != null) {
			context.emitDeclarationKind('mixin');
			emitTypeLiteralsDeclarations(compiler.node(construct, 'type')!, context);
		} else {
			context.emitDeclaration(node);
		}
	} else {
		forEachChild(node, compiler, (n) => emitTypeLiteralsDeclarations(n, context));
	}
}
