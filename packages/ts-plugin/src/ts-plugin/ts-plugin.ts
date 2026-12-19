import type ts from 'typescript';

import { LitLupe } from '@litlupe/analyzer';

import type { LitLupePluginContext } from './litlupe-plugin-context.js';

import { translateCodeFixes } from './translate/translate-code-fixes.js';
import { translateCompletions } from './translate/translate-completions.js';
import { translateDefinition } from './translate/translate-definition.js';
import { translateDiagnostics } from './translate/translate-diagnostics.js';
import { translateQuickInfo, translateCompletionDetails } from './translate/translate-display.js';
import { translateRenameInfo } from './translate/translate-rename-info.js';
import { translateRenameLocations } from './translate/translate-rename-locations.js';

export function decorateLanguageService(
	service: ts.LanguageService,
	context: LitLupePluginContext,
	disabled: () => boolean,
): ts.LanguageService {
	const lit = new LitLupe(context);
	const { ts, logger } = context;

	// Guard only Lit analysis. A native error or cancellation must reach tsserver without retries.
	function query<T>(name: keyof ts.LanguageService, work: () => T) {
		if (disabled()) {
			return undefined;
		}
		const start = context.config.logging === 'verbose' ? Date.now() : undefined;
		try {
			return work();
		} catch (error) {
			if (error instanceof ts.OperationCanceledException) {
				throw error;
			}
			logger.error(`Error [${name}]`, error);
			return undefined;
		} finally {
			if (start !== undefined) {
				const ms = Date.now() - start;
				logger.verbose(`[${name}] Finished (${ms}ms)`);
				if (ms > 100) {
					logger.warn(`[${name}] took long time to complete! (${ms}ms)`);
				}
			}
		}
	}

	return {
		...service,
		getCompletionEntryDetails(...args) {
			return (
				query('getCompletionEntryDetails', () => {
					const item = lit.getCompletionDetailsAtPosition(args[0], args[1], args[2]);
					return item && translateCompletionDetails(item, ts);
				}) ?? service.getCompletionEntryDetails(...args)
			);
		},
		getCompletionsAtPosition(...args) {
			return (
				query('getCompletionsAtPosition', () => {
					const entries = lit.getCompletionsAtPosition(args[0], args[1]);
					return entries && translateCompletions(entries, ts);
				}) ?? service.getCompletionsAtPosition(...args)
			);
		},
		getDefinitionAndBoundSpan(...args) {
			return (
				query('getDefinitionAndBoundSpan', () => {
					const definition = lit.getDefinitionAtPosition(args[0], args[1]);
					return definition && translateDefinition(definition, ts);
				}) ?? service.getDefinitionAndBoundSpan(...args)
			);
		},
		getQuickInfoAtPosition(...args) {
			return (
				query('getQuickInfoAtPosition', () => {
					const info = lit.getQuickInfoAtPosition(args[0], args[1]);
					return info && translateQuickInfo(info, ts);
				}) ?? service.getQuickInfoAtPosition(...args)
			);
		},
		getJsxClosingTagAtPosition(...args) {
			return (
				query('getJsxClosingTagAtPosition', () => lit.getClosingTagAtPosition(args[0], args[1])) ??
				service.getJsxClosingTagAtPosition(...args)
			);
		},
		getRenameInfo(...args) {
			return (
				query('getRenameInfo', () => {
					const info = lit.getRenameInfoAtPosition(args[0], args[1]);
					return info && translateRenameInfo(info, ts);
				}) ?? service.getRenameInfo(...args)
			);
		},
		getSemanticDiagnostics(...args) {
			const native = service.getSemanticDiagnostics(...args);
			const extra = query('getSemanticDiagnostics', () => {
				const file = service.getProgram()?.getSourceFile(args[0]);
				return file && translateDiagnostics(lit.getDiagnosticsInFile(args[0]), file, context);
			});
			return extra?.length ? [...native, ...extra] : native;
		},
		getCodeFixesAtPosition(...args) {
			const native = service.getCodeFixesAtPosition(...args);
			const extra = query('getCodeFixesAtPosition', () => {
				const [name, start, end] = args;
				return translateCodeFixes(lit.getCodeFixesAtPositionRange(name, { start, end }));
			});
			return extra?.length ? [...native, ...extra] : native;
		},
		getSignatureHelpItems(...args) {
			const result = service.getSignatureHelpItems(...args);
			if (!disabled() && result?.items.length === 1) {
				const part = result.items[0].prefixDisplayParts[0];
				if (part?.kind === 'aliasName' && (part.text === 'html' || part.text === 'css')) {
					return undefined;
				}
			}
			return result;
		},
		findRenameLocations(...args) {
			const [file, position] = args;
			// TypeScript overloads the fifth argument. Forward the original tuple unchanged.
			const native: readonly ts.RenameLocation[] | undefined = Reflect.apply(
				service.findRenameLocations,
				service,
				args,
			);
			return (
				query('findRenameLocations', () => {
					const edits = translateRenameLocations(lit.getRenameLocationsAtPosition(file, position));
					if (!native?.length) {
						return edits;
					}
					if (!edits.length) {
						return native;
					}
					// A native reference can cover the entire template, including both tag names.
					const byFile = Map.groupBy(edits, (edit) => edit.fileName);
					const disjoint = native.filter(
						(edit) =>
							!byFile
								.get(edit.fileName)
								?.some((other) => ts.textSpanOverlapsWith(edit.textSpan, other.textSpan)),
					);
					return [...disjoint, ...edits];
				}) ?? native
			);
		},
	};
}
