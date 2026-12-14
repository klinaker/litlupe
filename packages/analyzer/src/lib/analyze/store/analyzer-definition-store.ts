import type {
	AnalyzerResult,
	ComponentDeclaration,
	ComponentDefinition,
} from '@litlupe/web-component-analyzer';

export interface AnalyzerDefinitionStore {
	getAnalysisResultForFile(sourceFile: { fileName: string }): AnalyzerResult | undefined;
	getDefinitionsWithDeclarationInFile(sourceFile: { fileName: string }): ComponentDefinition[];
	getComponentDeclarationsInFile(sourceFile: { fileName: string }): ComponentDeclaration[];
	getDefinitionsForTagName(tagName: string): readonly ComponentDefinition[];
	getDefinitionForTagName(tagName: string): ComponentDefinition | undefined;
	getDefinitionsInFile(sourceFile: { fileName: string }): ComponentDefinition[];
}
