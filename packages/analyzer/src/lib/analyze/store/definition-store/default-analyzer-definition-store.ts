import type {
	AnalyzerResult,
	ComponentDeclaration,
	ComponentDefinition,
} from '@litlupe/web-component-analyzer';

import { visitAllHeritageClauses } from '@litlupe/web-component-analyzer';

import type { HtmlDataCollection, HtmlTag } from '../../parse/parse-html-data/html-tag.js';
import type { AnalyzerDefinitionStore } from '../analyzer-definition-store.js';

import { getDeclarationsInFile } from '../../util/component-util.js';

export class DefaultAnalyzerDefinitionStore implements AnalyzerDefinitionStore {
	private readonly files = new Map<string, { result: AnalyzerResult; html?: HtmlDataCollection }>();
	private readonly intersectingDefinitionsForFile = new Map<string, Set<ComponentDefinition>>();
	private byTag?: Map<string, ComponentDefinition[]>;

	constructor(private readonly publish?: (collections: HtmlDataCollection[]) => void) {}

	absorbAnalysisResult(
		sourceFile: { fileName: string },
		result: AnalyzerResult,
		html?: HtmlDataCollection,
	): void {
		this.forgetAnalysisResultForFile(sourceFile);
		if (
			!html?.tags.length &&
			!Object.values(html?.global ?? {}).some((entries) => entries.length)
		) {
			html = undefined;
		}
		this.files.set(sourceFile.fileName, { result, html });
		if (result.componentDefinitions.length || html) {
			this.byTag = undefined;
		}
		for (const definition of result.componentDefinitions) {
			for (const file of definitionFiles(definition)) {
				addToSetInMap(this.intersectingDefinitionsForFile, file, definition);
			}
		}
	}

	forgetAnalysisResultForFile(sourceFile: { fileName: string }): void {
		const entry = this.files.get(sourceFile.fileName);
		if (!entry) {
			return;
		}
		const { result, html } = entry;
		this.files.delete(sourceFile.fileName);
		if (result.componentDefinitions.length || html) {
			this.byTag = undefined;
		}
		for (const definition of result.componentDefinitions) {
			for (const file of definitionFiles(definition)) {
				const definitions = this.intersectingDefinitionsForFile.get(file);
				definitions?.delete(definition);
				if (definitions?.size === 0) {
					this.intersectingDefinitionsForFile.delete(file);
				}
			}
		}
	}

	getAnalysisResultForFile(sourceFile: { fileName: string }): AnalyzerResult | undefined {
		return this.files.get(sourceFile.fileName)?.result;
	}

	*filesToRecheck(reexportsChanged: boolean, domLibrary?: string): Iterable<string> {
		for (const [fileName, { result }] of this.files) {
			if (fileName === domLibrary) {
				continue;
			}
			// Re-export edits can redirect a constructor or base class while both files
			// stay in the program. Revisit cross-file definitions without a second import graph.
			if (
				result.hasUnresolvedDefinitions ||
				(reexportsChanged && result.componentDefinitions.some((d) => definitionFiles(d).size > 1))
			) {
				yield fileName;
			}
		}
	}

	/** Rebuild both views together, once per batch of changed component files. */
	refreshDeclarations(): ReadonlyMap<string, ComponentDefinition[]> {
		if (this.byTag) {
			return this.byTag;
		}
		const declarations: HtmlDataCollection[] = [];
		const contributions: { definition: ComponentDefinition; tag?: HtmlTag }[] = [];
		for (const path of [...this.files.keys()].sort()) {
			const { result, html } = this.files.get(path)!;
			result.componentDefinitions.forEach((definition, index) =>
				contributions.push({ definition, tag: html?.tags[index] }),
			);
			if (html) {
				declarations.push({ tags: [], global: html.global });
			}
		}
		// Prefer a resolved registration over a type map. Stable file and source order
		// break ties, independent of which file was edited last.
		contributions.sort((a, b) => priority(a.definition) - priority(b.definition));
		this.byTag = Map.groupBy(
			contributions.map((c) => c.definition),
			(d) => d.tagName,
		);
		declarations.push({ tags: contributions.flatMap((c) => c.tag ?? []), global: {} });
		this.publish?.(declarations);
		return this.byTag;
	}

	getDefinitionsWithDeclarationInFile(sourceFile: { fileName: string }): ComponentDefinition[] {
		return Array.from(this.intersectingDefinitionsForFile.get(sourceFile.fileName) || []);
	}

	getComponentDeclarationsInFile(sourceFile: { fileName: string }): ComponentDeclaration[] {
		const declarations = new Set<ComponentDeclaration>();

		for (const definition of this.intersectingDefinitionsForFile.get(sourceFile.fileName) || []) {
			for (const declaration of getDeclarationsInFile(definition, sourceFile)) {
				declarations.add(declaration);
			}
		}

		return Array.from(declarations);
	}

	getDefinitionsForTagName(tagName: string): readonly ComponentDefinition[] {
		return this.refreshDeclarations().get(tagName) ?? [];
	}

	getDefinitionForTagName(tagName: string): ComponentDefinition | undefined {
		return this.getDefinitionsForTagName(tagName).at(-1);
	}

	getDefinitionsInFile(sourceFile: { fileName: string }): ComponentDefinition[] {
		const result = this.getAnalysisResultForFile(sourceFile);
		return (result != null && result.componentDefinitions) || [];
	}
}

function priority(definition: ComponentDefinition): number {
	if (!definition.declaration) {
		return 0;
	}
	return definition.hasRegistration ? 2 : 1;
}

function definitionFiles(definition: ComponentDefinition): Set<string> {
	const files = new Set([definition.sourceFile.fileName]);
	// A resolved tag literal can live in a different file from both the registration and class.
	for (const name of definition.tagNameNodes) {
		files.add(name.fileName);
	}

	function addDeclarationFiles(declaration: ComponentDeclaration) {
		files.add(declaration.sourceFile.fileName);
		for (const node of declaration.declarationNodes) {
			files.add(node.fileName);
		}
	}

	if (definition.declaration != null) {
		addDeclarationFiles(definition.declaration);
		visitAllHeritageClauses(definition.declaration, (clause) => {
			if (clause.declaration != null) {
				addDeclarationFiles(clause.declaration);
			}
		});
	}
	return files;
}

function addToSetInMap<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
	const set = map.get(key) || new Set();
	set.add(value);
	map.set(key, set);
}
