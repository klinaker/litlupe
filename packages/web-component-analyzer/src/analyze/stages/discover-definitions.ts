import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';
import type { CompilerNode } from '../compiler-interface.js';
import type { DefinitionNodeResult } from '../flavors/analyzer-flavor.js';
import type { ComponentDeclaration } from '../types/component-declaration.js';
import type { ComponentDefinition } from '../types/component-definition.js';

import { getSymbol, resolveSymbolDeclarations } from '../util/resolve-declarations.js';
import { visitDefinitions } from './flavor/visit-definitions.js';

/**
 * Visits the source file and finds all component definitions using flavors
 * @param sourceFile
 * @param context
 * @param analyzeDeclaration
 */
export function discoverDefinitions(
	sourceFile: CompilerNode,
	context: AnalyzerVisitContext,
	analyzeDeclaration: (
		definition: ComponentDefinition,
		declarationNodes: CompilerNode[],
	) => ComponentDeclaration | undefined,
): ComponentDefinition[] {
	// Find all definitions in the file using flavors
	const definitionResults = analyzeAndDedupeDefinitions(sourceFile, context);

	return Array.from(definitionResults.entries()).map(([definition, declarationSet]) => ({
		...definition,
		declaration: analyzeDeclaration(definition, Array.from(declarationSet)),
	}));
}

/**
 * Finds all component definitions in a file and combine multiple declarations with same tag name.
 * @param sourceFile
 * @param context
 */
function analyzeAndDedupeDefinitions(
	sourceFile: CompilerNode,
	context: AnalyzerVisitContext,
): Map<ComponentDefinition, Set<CompilerNode>> {
	const compiler = context.compiler;
	if (sourceFile == null) {
		return new Map();
	}

	// Keep a map of "tag name" ==> "definition"
	const tagNameDefinitionMap: Map<string, ComponentDefinition> = new Map();

	// Keep a map of "definition" ==> "declaration nodes"
	const definitionToDeclarationMap: Map<ComponentDefinition, Set<CompilerNode>> = new Map();

	// Discover definitions using flavors
	visitDefinitions(sourceFile, context, (results) => {
		// Definitions are unique by tag name and are merged when pointing to multiple declaration nodes.
		// This is because multiple definitions can exist side by side for the same tag name (think global TagName type definition and customElements.define)
		for (const result of results) {
			// Find existing definition with the result name
			let definition = tagNameDefinitionMap.get(result.tagName);

			if (definition == null) {
				// No existing definition was found, - create one!
				definition = {
					sourceFile: compiler.location(sourceFile),
					tagName: result.tagName,
					tagNameNodes: new Set(),
					identifierNodes: new Set(),
				};

				tagNameDefinitionMap.set(result.tagName, definition);
			}

			const identifier = result.identifierNode && compiler.location(result.identifierNode);
			if (identifier) {
				definition.identifierNodes.add(identifier);
			}
			if (result.isRegistration) {
				definition.hasRegistration = true;
				// Keep an entry even when a factory hides the constructor.
				(definition.registrationNodes ??= []).push(identifier);
			}

			// Add the discovered tag name node to the definition
			if (result.tagNameNode) {
				definition.tagNameNodes.add(compiler.location(result.tagNameNode));
			}

			// Add the discovered declaration node to the map from "definition" ==> "declaration nodes"
			let declarationNodeSet = definitionToDeclarationMap.get(definition);
			if (declarationNodeSet == null) {
				declarationNodeSet = new Set();
				definitionToDeclarationMap.set(definition, declarationNodeSet);
			}

			for (const decl of definitionDeclarations(result, context)) {
				declarationNodeSet.add(decl);
			}
		}
	});

	// Remove duplicates where "tagName" is equals to "" if the declaration node is not used in any other definition.
	const results = Array.from(definitionToDeclarationMap.entries());
	for (const [definition, declarations] of results) {
		if (definition.tagName === '') {
			for (const [checkDefinition, checkDeclarations] of results) {
				// Find duplicated based on overlapping declarations
				if (
					definition !== checkDefinition &&
					Array.from(declarations).find((decl) => checkDeclarations.has(decl) != null)
				) {
					definitionToDeclarationMap.delete(definition);
					break;
				}
			}
		}
	}

	return definitionToDeclarationMap;
}

function definitionDeclarations(result: DefinitionNodeResult, context: AnalyzerVisitContext) {
	const { compiler } = context;
	const symbol = result.identifierNode && getSymbol(result.identifierNode, context);
	return symbol
		? resolveSymbolDeclarations(symbol, compiler)
		: result.declarationNode
			? [result.declarationNode]
			: [];
}
