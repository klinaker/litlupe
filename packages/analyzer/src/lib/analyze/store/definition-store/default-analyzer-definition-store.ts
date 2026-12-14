import type {
	AnalyzerResult,
	ComponentDeclaration,
	ComponentDefinition,
} from '@litlupe/web-component-analyzer';

import { visitAllHeritageClauses } from '@litlupe/web-component-analyzer';

import type { AnalyzerDefinitionStore } from '../analyzer-definition-store.js';

import { getDeclarationsInFile } from '../../util/component-util.js';

export class DefaultAnalyzerDefinitionStore implements AnalyzerDefinitionStore {
	private analysisResultForFile = new Map<string, AnalyzerResult>();
	private definitionsForTagName = new Map<string, ComponentDefinition[]>();

	private intersectingDefinitionsForFile = new Map<string, Set<ComponentDefinition>>();

	absorbAnalysisResult(sourceFile: { fileName: string }, result: AnalyzerResult): void {
		this.analysisResultForFile.set(sourceFile.fileName, result);

		for (const definition of result.componentDefinitions) {
			const candidates = this.definitionsForTagName.get(definition.tagName) ?? [];
			candidates.push(definition);
			this.definitionsForTagName.set(definition.tagName, candidates);
			for (const file of definitionFiles(definition)) {
				addToSetInMap(this.intersectingDefinitionsForFile, file, definition);
			}
		}
	}

	forgetAnalysisResultForFile(sourceFile: { fileName: string }): void {
		const result = this.analysisResultForFile.get(sourceFile.fileName);
		if (result == null) {
			return;
		}

		for (const definition of result.componentDefinitions) {
			const remaining = this.getDefinitionsForTagName(definition.tagName).filter(
				(d) => d !== definition,
			);
			if (remaining.length) {
				this.definitionsForTagName.set(definition.tagName, remaining);
			} else {
				this.definitionsForTagName.delete(definition.tagName);
			}
			for (const file of definitionFiles(definition)) {
				const definitions = this.intersectingDefinitionsForFile.get(file);
				definitions?.delete(definition);
				if (definitions?.size === 0) {
					this.intersectingDefinitionsForFile.delete(file);
				}
			}
		}

		this.analysisResultForFile.delete(sourceFile.fileName);
	}

	getAnalysisResultForFile(sourceFile: { fileName: string }): AnalyzerResult | undefined {
		return this.analysisResultForFile.get(sourceFile.fileName);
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
		return this.definitionsForTagName.get(tagName) ?? [];
	}

	getDefinitionForTagName(tagName: string): ComponentDefinition | undefined {
		return this.definitionsForTagName.get(tagName)?.at(-1);
	}

	getDefinitionsInFile(sourceFile: { fileName: string }): ComponentDefinition[] {
		const result = this.analysisResultForFile.get(sourceFile.fileName);
		return (result != null && result.componentDefinitions) || [];
	}
}

function definitionFiles(definition: ComponentDefinition): Set<string> {
	const files = new Set([definition.sourceFile.fileName]);
	// A resolved tag literal can live in a different file from both the registration and class.
	for (const name of definition.tagNameNodes) {
		files.add(name.fileName);
	}
	if (definition.declaration != null) {
		files.add(definition.declaration.sourceFile.fileName);
		for (const node of definition.declaration.declarationNodes) {
			files.add(node.fileName);
		}
		visitAllHeritageClauses(definition.declaration, (clause) => {
			if (clause.declaration != null) {
				files.add(clause.declaration.sourceFile.fileName);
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
