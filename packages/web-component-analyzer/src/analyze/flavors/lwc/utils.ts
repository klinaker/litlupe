import { existsSync, readFileSync } from 'fs';

import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';

import { getDecorators } from '../../util/ast-util.js';
import { camelToDashCase } from '../../util/text-util.js';
import { parseJsDocForNode } from '../js-doc/parse-js-doc-for-node.js';

// Discover TS nodes
// https://ts-ast-viewer.com/#

type ComponentRef = { tagName: string };

export function getLwcComponent(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): ComponentRef | undefined {
	return _isLwcComponent(node, context);
}

function _isLwcComponent(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): ComponentRef | undefined {
	const compiler = context.compiler;
	// Return right away if the node is not a class declaration
	if (!compiler.is(node, 'ClassDeclaration')) {
		return undefined;
	}

	const jsName = compiler.fileInfo(compiler.file(node)).fileName;

	const splitjsName = jsName.split('/');
	if (splitjsName.length < 3) {
		return;
	}
	const nameSpace = splitjsName[splitjsName.length - 3];
	const componentName = splitjsName[splitjsName.length - 2];
	const tagName = nameSpace + '-' + camelToDashCase(componentName);

	// Main case (~100% of the cases)
	// The class is a default export and there is a template (.html) starting with <template>
	// Moreover the JS file name should match the directory name, minus the extension (js|ts)
	//    https://lwc.dev/guide/reference#html-file
	const modifiers = compiler.modifiers(node);
	if (
		modifiers.includes('Export') &&
		modifiers.includes('Default') &&
		(jsName.endsWith('.js') || jsName.endsWith('.ts'))
	) {
		const fileName = splitjsName[splitjsName.length - 1];
		const fileNoExt = fileName.substring(0, fileName.length - 3);
		if (fileNoExt === componentName) {
			const htmlName = jsName.substring(0, jsName.length - 3) + '.html';
			if (existsSync(htmlName)) {
				const content = readFileSync(htmlName, 'utf8').trim();
				if (content.startsWith('<template>')) {
					return { tagName };
				}
			}
		}
	}

	// Edge case
	// The components are not matching the file naming recommendations, so we check the inheritance
	const lightning = inheritFromLightning(node, context);
	if (lightning) {
		return { tagName };
	}

	// Finally, we use a JS doc definition in case none of the above work
	// This is the last resort
	const v = parseJsDocForNode(
		node,
		['lwcelement'],
		(tagNode, { name }) => {
			return { tagName: name || tagName };
		},
		context,
	);
	if (v && v.length === 1) {
		return v[0] as ComponentRef;
	}

	return;
}

// Check if the Class inherits from lighning
// For now, we just check one level
function inheritFromLightning(node: CompilerNode, context: AnalyzerVisitContext): boolean {
	const { compiler } = context;
	if (compiler.nodes(node, 'heritageClauses')) {
		for (const clause of compiler.nodes(node, 'heritageClauses')) {
			// OK we are getting strange results here with the token beeing 87 (ElseKeyword), 89 (ExportKeyword)
			// Not sure why for now, so we skip checking the keyword as 'LightningElement' is dicriminant enough
			if (compiler.value(clause, 'token') == 'ExtendsKeyword') {
				const symbol = compiler.symbolAt(
					compiler.node(compiler.nodes(clause, 'types')[0], 'expression')!,
				);
				if (symbol != null && compiler.symbolInfo(symbol).name === 'LightningElement') {
					return true;
				}
			}
		}
	}
	return false;
}

/**
 * Checks if the element has an lwc property decorator (@api).
 * @param node
 * @param context
 */
export function hasLwcApiPropertyDecorator(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): boolean {
	const { compiler } = context;

	// Find a decorator with "api" name.
	for (const decorator of getDecorators(node, context)) {
		const expression = compiler.node(decorator, 'expression')!;

		// We find the first decorator calling specific identifier name (@api)
		// Note that this is not a call expression, so we just check that the decorator is an identifier
		if (compiler.is(expression, 'Identifier')) {
			const kind = String(compiler.value(expression, 'text'));
			if (kind === 'api') {
				return true;
			}
		}
	}
	return false;
}
