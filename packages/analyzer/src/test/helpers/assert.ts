import { expect } from 'vitest';

import type { LitLupeRuleId } from '../../lib/analyze/litlupe-config.js';
import type { LitDiagnostic } from '../../lib/analyze/types/lit-diagnostic.js';

function formatDiagnostics(diagnostics: LitDiagnostic[]): string {
	return diagnostics.map((diagnostic) => `${diagnostic.source}: ${diagnostic.message}`).join('\n');
}

export function hasDiagnostic(diagnostics: LitDiagnostic[], ruleName: LitLupeRuleId): void {
	expect(
		diagnostics.map((diagnostic) => diagnostic.source),
		formatDiagnostics(diagnostics),
	).toEqual([ruleName]);
}

export function hasNoDiagnostics(diagnostics: LitDiagnostic[]): void {
	expect(diagnostics, formatDiagnostics(diagnostics)).toEqual([]);
}
