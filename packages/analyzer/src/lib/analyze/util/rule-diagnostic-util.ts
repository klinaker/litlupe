import type { LitLupeContext } from '../litlupe-context.js';
import type { ReportedRuleDiagnostic } from '../rule-collection.js';
import type { LitDiagnostic } from '../types/lit-diagnostic.js';

import { litDiagnosticRuleSeverity, ruleIdCode } from '../litlupe-config.js';

export function convertRuleDiagnosticToLitDiagnostic(
	reported: ReportedRuleDiagnostic,
	context: LitLupeContext,
): LitDiagnostic {
	const source = reported.source;
	const { message, location, fixMessage, suggestion } = reported.diagnostic;

	return {
		fixMessage,
		location,
		suggestion,
		message,
		source,
		fileName: context.currentFileName,
		severity: litDiagnosticRuleSeverity(context.config, source),
		code: ruleIdCode(source),
	};
}
