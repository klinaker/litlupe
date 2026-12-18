import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';
import type { CompilerNode } from '../compiler-interface.js';
import type {
	AnalyzerDeclarationVisitContext,
	ComponentFeatureCollection,
} from '../flavors/analyzer-flavor.js';
import type { ComponentDeclaration } from '../types/component-declaration.js';

import { getJsDoc } from '../util/js-doc-util.js';
import { getSymbol, resolveDeclarations, getNodeName } from '../util/resolve-declarations.js';
import { discoverFeatures } from './discover-features.js';
import { discoverInheritance } from './discover-inheritance.js';
import { excludeNode } from './flavor/exclude-node.js';
import { refineDeclaration } from './flavor/refine-declaration.js';
import { mergeFeatures } from './merge/merge-features.js';

/**
 * Discovers features on component declaration nodes
 * @param initialDeclarationNodes
 * @param baseContext
 * @param options
 */
export function analyzeComponentDeclaration(
	initialDeclarationNodes: CompilerNode[],
	baseContext: AnalyzerVisitContext,
	options: { visitedNodes?: Set<CompilerNode> } = {},
): ComponentDeclaration | undefined {
	const compiler = baseContext.compiler;
	const mainDeclarationNode = initialDeclarationNodes[0];
	if (mainDeclarationNode == null) {
		return undefined;
		//throw new Error("Couldn't find main declaration node");
	}

	const cacheKey = JSON.stringify(compiler.location(mainDeclarationNode));
	const cached = baseContext.cache.declarations.get(cacheKey);
	if (cached != null) {
		return cached;
	}

	options.visitedNodes = options.visitedNodes || new Set();

	// Discover inheritance
	const { declarationKind, declarationNodes, heritageClauses } = discoverInheritance(
		initialDeclarationNodes,
		options.visitedNodes,
		baseContext,
	);

	// Expand all heritage clauses with the component declaration
	for (const heritageClause of heritageClauses) {
		// Only resolve declarations we haven't yet seen and shouldn't be excluded
		const resolved = resolveDeclarations(heritageClause.identifier, baseContext);
		if (!resolved.length) {
			baseContext.cache.hasUnresolvedDefinitions = true;
		}
		const declarations = resolved.filter(
			(n) => !options.visitedNodes?.has(n) && !shouldExcludeNode(n, baseContext),
		);

		if (declarations.length > 0) {
			heritageClause.declaration = analyzeComponentDeclaration(declarations, baseContext, options);
		}
	}

	// Get symbol of main declaration node
	const symbol = getSymbol(mainDeclarationNode, baseContext);

	const sourceFile = compiler.file(mainDeclarationNode);

	const baseDeclaration: ComponentDeclaration = {
		sourceFile: compiler.location(sourceFile),
		node: compiler.location(mainDeclarationNode),
		declarationNodes: new Set(declarationNodes.map((node) => compiler.location(node))),
		symbol: symbol == null ? undefined : compiler.symbolInfo(symbol).name,
		heritageClauses: heritageClauses.map((clause) => ({
			...clause,
			identifier: compiler.location(clause.identifier),
		})),
		kind: declarationKind || 'class',
		events: [],
		cssParts: [],
		cssProperties: [],
		members: [],
		methods: [],
		slots: [],
		jsDoc: getJsDoc(mainDeclarationNode, baseContext.compiler),
	};

	// Add the "get declaration" hook to the context
	const context: AnalyzerDeclarationVisitContext = {
		...baseContext,
		declarationNode: mainDeclarationNode,
		sourceFile: compiler.file(mainDeclarationNode),
		getDeclaration: () => baseDeclaration,
	};

	// Find features on all declaration nodes
	const featureCollections: ComponentFeatureCollection[] = [];

	for (const node of declarationNodes) {
		if (shouldExcludeNode(node, context)) {
			continue;
		}

		// Discover component features using flavors
		featureCollections.push(
			discoverFeatures(node, {
				...context,
				declarationNode: node,
				sourceFile: compiler.file(node),
			}),
		);
	}

	// Add all inherited features to the feature collections array
	for (const heritageClause of heritageClauses) {
		if (heritageClause.declaration != null) {
			featureCollections.push({
				...heritageClause.declaration,
				members: heritageClause.declaration.members,
			});
		}
	}

	// If all nodes were excluded, return empty declaration
	if (featureCollections.length === 0) {
		return baseDeclaration;
	}

	// Merge all features into one single collection prioritizing features found in first
	const mergedFeatureCollection = mergeFeatures(featureCollections, context);

	// Refine the declaration and return the result
	const refinedDeclaration = refineDeclaration(
		{
			...baseDeclaration,
			cssParts: mergedFeatureCollection.cssParts,
			cssProperties: mergedFeatureCollection.cssProperties,
			events: mergedFeatureCollection.events,
			methods: mergedFeatureCollection.methods,
			members: mergedFeatureCollection.members,
			slots: mergedFeatureCollection.slots,
		},
		context,
	);

	Object.assign(baseDeclaration, refinedDeclaration);

	// This context lives for one analysis only. Preserve shared inherited metadata
	// instead of serializing and cloning the entire inheritance graph on every hit.
	baseContext.cache.declarations.set(cacheKey, baseDeclaration);
	return baseDeclaration;
}

/**
 * Returns if a node should be excluded from the analyzing
 * @param node
 * @param context
 */
function shouldExcludeNode(node: CompilerNode, context: AnalyzerVisitContext): boolean {
	// Uses flavors to determine if the node should be excluded
	if (excludeNode(node, context)) {
		return true;
	}

	// It's possible to exclude declaration names
	const name = getNodeName(node, context);

	if (name != null && context.config.excludedDeclarationNames?.includes(name)) {
		return true;
	}

	return false;
}
