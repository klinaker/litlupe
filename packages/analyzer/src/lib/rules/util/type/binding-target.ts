import type { LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { HtmlTag } from '../../../analyze/parse/parse-html-data/html-tag.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { HtmlNode } from '../../../analyze/types/html-node/html-node-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { convertComponentDeclarationToHtmlTag } from '../../../analyze/parse/convert-component-definitions-to-html-collection.js';
import { isTypeOnlyDependency } from '../../../analyze/parse/parse-dependencies/visit-dependencies.js';

const importedTags = new WeakMap<LitCompilerOperation, Map<HtmlNode, HtmlTag | undefined>>();

// A package may describe its registration only in a declaration map. A real
// registration elsewhere in the program (e.g. a test double) wins globally.
// Prefer the bare import only when it is the sole local or imported definition.
function importedTag(node: HtmlNode, context: RuleModuleContext): HtmlTag | undefined {
	const { operation: op, file, definitionStore } = context;
	const definitions = definitionStore.getDefinitionsForTagName(node.tagName);
	if (
		definitions.length < 2 ||
		!definitions.some(
			(d) => !d.hasRegistration && d.declaration && /\.d\.[cm]?ts$/.test(d.sourceFile.fileName),
		)
	) {
		return;
	}
	let cache = importedTags.get(op);
	if (!cache) {
		importedTags.set(op, (cache = new Map()));
	}
	if (!cache.has(node)) {
		const { imports, sideEffects } = directImports(context);
		const matches = definitions.filter(
			(d) => d.sourceFile.fileName === file.fileName || imports.has(d.sourceFile.fileName),
		);
		const [match] = matches;
		cache.set(
			node,
			matches.length === 1 && match.declaration && sideEffects.has(match.sourceFile.fileName)
				? convertComponentDeclarationToHtmlTag(match.declaration, match, { operation: op })
				: undefined,
		);
	}
	return cache.get(node);
}

export function bindingTarget(attr: HtmlNodeAttr, context: RuleModuleContext) {
	const tag = attr.modifier === '.' ? importedTag(attr.htmlNode, context) : undefined;
	const property = tag && propertyByName(tag, attr.name);
	return {
		target: property ?? context.htmlStore.getHtmlAttrTarget(attr),
		tag: property ? tag : undefined,
	};
}

function directImports({ operation: op, file }: RuleModuleContext) {
	const imports = new Set<string>();
	const sideEffects = new Set<string>();
	const source = op.sourceFile(file.fileName)!;
	for (const statement of op.nodes(source, 'statements')) {
		const isImport = op.is(statement, 'ImportDeclaration');
		if (!isImport && !op.is(statement, 'ExportDeclaration')) {
			continue;
		}
		const specifier = op.node(statement, 'moduleSpecifier');
		if (!specifier || isTypeOnlyDependency(statement, op)) {
			continue;
		}
		const resolved = op.resolveModule(specifier);
		if (!resolved) {
			continue;
		}
		const { fileName: name, isDeclarationFile } = op.fileInfo(resolved);
		imports.add(name);
		if (isImport && !op.node(statement, 'importClause') && isDeclarationFile) {
			sideEffects.add(name);
		}
	}
	return { imports, sideEffects };
}

export function propertyByName(tag: HtmlTag, name: string) {
	return tag.properties.find((p) => p.name.toLowerCase() === name.toLowerCase());
}
