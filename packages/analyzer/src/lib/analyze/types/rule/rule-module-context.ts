import type { LitCompilerOperation, CompilerFileInfo } from '../../compiler-interface.js';
import type { LitLupeConfig } from '../../litlupe-config.js';
import type { LitLupeLogger } from '../../litlupe-logger.js';
import type { AnalyzerDefinitionStore } from '../../store/analyzer-definition-store.js';
import type { AnalyzerDependencyStore } from '../../store/analyzer-dependency-store.js';
import type { AnalyzerDocumentStore } from '../../store/analyzer-document-store.js';
import type { AnalyzerHtmlStore } from '../../store/analyzer-html-store.js';
import type { RuleDiagnostic } from './rule-diagnostic.js';

export interface RuleModuleContext {
	readonly operation: LitCompilerOperation;
	readonly file: CompilerFileInfo;

	readonly htmlStore: AnalyzerHtmlStore;
	readonly dependencyStore: AnalyzerDependencyStore;
	readonly documentStore: AnalyzerDocumentStore;
	readonly definitionStore: AnalyzerDefinitionStore;

	readonly logger: LitLupeLogger;
	readonly config: LitLupeConfig;
	readonly recordTiming?: (phase: string, milliseconds: number) => void;

	report(diagnostic: RuleDiagnostic): void;
	break(): void;
}
