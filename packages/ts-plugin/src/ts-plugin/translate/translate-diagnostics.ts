import type { LitDiagnostic } from '@litlupe/analyzer';
import type { DiagnosticMessageChain, DiagnosticWithLocation, SourceFile } from 'typescript';

import { DIAGNOSTIC_SOURCE } from '@litlupe/analyzer';

import type { LitLupePluginContext } from '../litlupe-plugin-context.js';

import { translateRange } from './translate-range.js';

export function translateDiagnostics(
	reports: LitDiagnostic[],
	file: SourceFile,
	context: LitLupePluginContext,
): DiagnosticWithLocation[] {
	return reports.map((report) => translateDiagnostic(report, file, context));
}

function translateDiagnostic(
	diagnostic: LitDiagnostic,
	file: SourceFile,
	context: LitLupePluginContext,
): DiagnosticWithLocation {
	const span = translateRange(diagnostic.location);
	const category =
		diagnostic.severity === 'error'
			? context.ts.DiagnosticCategory.Error
			: context.ts.DiagnosticCategory.Warning;
	const code = diagnostic.code ?? 0;
	const baseMessage = `${diagnostic.message}${diagnostic.fixMessage == null ? '' : ` ${diagnostic.fixMessage}`}`;
	const messageText: string | DiagnosticMessageChain =
		!context.config.dontShowSuggestions && diagnostic.suggestion
			? {
					messageText: baseMessage,
					code,
					category,
					next: [
						{
							messageText: diagnostic.suggestion,
							code: 0,
							category: context.ts.DiagnosticCategory.Suggestion,
						},
					],
				}
			: baseMessage;

	return {
		...span,
		file,
		messageText,
		category,
		code,
		source: diagnostic.source == null ? undefined : `${DIAGNOSTIC_SOURCE}(${diagnostic.source})`,
	};
}
