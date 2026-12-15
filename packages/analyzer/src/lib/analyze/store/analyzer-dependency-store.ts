export interface AnalyzerDependencyStore {
	hasTagNameBeenImported(fileName: string, tagName: string, requireRegistration?: boolean): boolean;
}
