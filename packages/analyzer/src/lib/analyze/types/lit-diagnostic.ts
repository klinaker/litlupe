import type { LitLupeRuleId } from '../litlupe-config.js';
import type { SourceFileRange } from './range.js';

export type LitDiagnosticSeverity = 'error' | 'warning';

export interface LitDiagnostic {
	location: SourceFileRange;
	code?: number;
	message: string;
	fixMessage?: string;
	suggestion?: string;
	source: LitLupeRuleId;
	severity: LitDiagnosticSeverity;
	fileName: string;
}
