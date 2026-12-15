import type { ComponentDefinition } from '@litlupe/web-component-analyzer';

import type { AnalyzerDependencyStore } from '../analyzer-dependency-store.js';

export class DefaultAnalyzerDependencyStore implements AnalyzerDependencyStore {
	private importedComponentDefinitionsInFile = new Map<string, ComponentDefinition[]>();

	absorbComponentDefinitionsForFile(
		sourceFile: { fileName: string },
		result: ComponentDefinition[],
	): void {
		this.importedComponentDefinitionsInFile.set(sourceFile.fileName, result);
	}

	/**
	 * Returns if a component for a specific file has been imported.
	 * @param fileName
	 * @param tagName
	 */
	hasTagNameBeenImported(fileName: string, tagName: string, requireRegistration = false): boolean {
		for (const file of this.importedComponentDefinitionsInFile.get(fileName) || []) {
			if (file.tagName === tagName && (!requireRegistration || file.hasRegistration)) {
				return true;
			}
		}

		return false;
	}
}
