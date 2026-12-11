import type { CompilerFileInfo as SourceFile } from '../../analyze/compiler-interface.js';
import type { LitDiagnostic } from '../../analyze/types/lit-diagnostic.js';
import type { LitLupeCliConfig } from '../litlupe-cli-config.js';

export interface AnalysisStats {
	diagnostics: number;
	errors: number;
	warnings: number;
	filesWithProblems: number;
	totalFiles: number;
}

export interface DiagnosticFormatter {
	report(stats: AnalysisStats, config: LitLupeCliConfig): string | undefined;
	diagnosticTextForFile(
		file: SourceFile,
		diagnostics: LitDiagnostic[],
		config: LitLupeCliConfig,
	): string | undefined;
}
