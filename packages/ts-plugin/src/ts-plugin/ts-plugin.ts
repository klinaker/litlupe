import type { ProjectOptions } from '@litlupe/analyzer/config';
import type {
	CodeFixAction,
	CompletionEntryDetails,
	CompletionInfo,
	DefinitionInfoAndBoundSpan,
	Diagnostic,
	JsxClosingTagInfo,
	LanguageService,
	Program,
	QuickInfo,
	RenameInfo,
	RenameLocation,
	SignatureHelpItems,
	UserPreferences,
} from 'typescript';

import { LitLupe } from '@litlupe/analyzer';

import type { LitLupePluginContext } from './litlupe-plugin-context.js';

import { translateCodeFixes } from './translate/translate-code-fixes.js';
import { translateCompletionDetails } from './translate/translate-completion-details.js';
import { translateCompletions } from './translate/translate-completions.js';
import { translateDefinition } from './translate/translate-definition.js';
import { translateDiagnostics } from './translate/translate-diagnostics.js';
import { translateQuickInfo } from './translate/translate-quick-info.js';
import { translateRenameInfo } from './translate/translate-rename-info.js';
import { translateRenameLocations } from './translate/translate-rename-locations.js';

export class LitLupeTsPlugin {
	private litLupe: LitLupe;

	private get program(): Program {
		return this.prevLangService.getProgram()!;
	}

	constructor(
		private prevLangService: LanguageService,
		public readonly context: LitLupePluginContext,
		readonly refresh: (override?: ProjectOptions) => void,
	) {
		this.litLupe = new LitLupe(context);
	}

	// All methods in this file use ...args because these methods should override
	// the methods on prevLangService, but that object may come from a future
	// version of TypeScript with more parameters, and we want to pass them
	// through in that case.

	getCompletionEntryDetails(
		...args: Parameters<LanguageService['getCompletionEntryDetails']>
	): CompletionEntryDetails | undefined {
		const [fileName, position, name] = args;
		const result = this.litLupe.getCompletionDetailsAtPosition(fileName, position, name);
		return (
			(result && translateCompletionDetails(result, this.context)) ||
			this.prevLangService.getCompletionEntryDetails(...args)
		);
	}

	getCompletionsAtPosition(
		...args: Parameters<LanguageService['getCompletionsAtPosition']>
	): CompletionInfo | undefined {
		const [fileName, position] = args;
		const result = this.litLupe.getCompletionsAtPosition(fileName, position);
		return (
			(result && translateCompletions(result, this.context.ts)) ||
			this.prevLangService.getCompletionsAtPosition(...args)
		);
	}

	getSemanticDiagnostics(
		...args: Parameters<LanguageService['getSemanticDiagnostics']>
	): Diagnostic[] {
		const [fileName] = args;
		const file = this.program.getSourceFile(fileName)!;

		const result = this.litLupe.getDiagnosticsInFile(fileName);
		const prevResult = this.prevLangService.getSemanticDiagnostics(...args) || [];

		return [...prevResult, ...translateDiagnostics(result, file, this.context)];
	}

	getDefinitionAndBoundSpan(
		...args: Parameters<LanguageService['getDefinitionAndBoundSpan']>
	): DefinitionInfoAndBoundSpan | undefined {
		const [fileName, position] = args;
		const definition = this.litLupe.getDefinitionAtPosition(fileName, position);
		return (
			(definition && translateDefinition(definition, this.context.ts)) ||
			this.prevLangService.getDefinitionAndBoundSpan(...args)
		);
	}

	getCodeFixesAtPosition(
		...args: Parameters<LanguageService['getCodeFixesAtPosition']>
	): readonly CodeFixAction[] {
		const [fileName, start, end] = args;
		const file = this.program.getSourceFile(fileName)!;

		const prevResult = this.prevLangService.getCodeFixesAtPosition(...args) || [];
		const codeFixes = translateCodeFixes(
			this.litLupe.getCodeFixesAtPositionRange(fileName, { start, end }),
			file,
		);

		return [...prevResult, ...codeFixes];
	}

	getQuickInfoAtPosition(
		...args: Parameters<LanguageService['getQuickInfoAtPosition']>
	): QuickInfo | undefined {
		const [fileName, position] = args;
		const quickInfo = this.litLupe.getQuickInfoAtPosition(fileName, position);
		return (
			(quickInfo && translateQuickInfo(quickInfo, this.context.ts)) ||
			this.prevLangService.getQuickInfoAtPosition(...args)
		);
	}

	getJsxClosingTagAtPosition(
		...args: Parameters<LanguageService['getJsxClosingTagAtPosition']>
	): JsxClosingTagInfo | undefined {
		const [fileName, position] = args;
		const result = this.litLupe.getClosingTagAtPosition(fileName, position);
		return result || this.prevLangService.getJsxClosingTagAtPosition(...args);
	}

	getSignatureHelpItems(
		...args: Parameters<LanguageService['getSignatureHelpItems']>
	): SignatureHelpItems | undefined {
		const result = this.prevLangService.getSignatureHelpItems(...args);

		// Test if the signature is "html" or "css"
		// Don't return a signature if trying to show signature for the html/css tagged template literal
		if (result != null && result.items.length === 1) {
			const displayPart = result.items[0].prefixDisplayParts[0];
			if (
				displayPart.kind === 'aliasName' &&
				(displayPart.text === 'html' || displayPart.text === 'css')
			) {
				return undefined;
			}
		}

		return result;
	}

	// this overload is only included to make the typescript compiler happy.
	/** @deprecated Pass `providePrefixAndSuffixTextForRename` as part of a `UserPreferences` parameter. */
	findRenameLocations(
		fileName: string,
		position: number,
		findInStrings: boolean,
		findInComments: boolean,
		providePrefixAndSuffixTextForRename?: boolean,
	): readonly RenameLocation[] | undefined;
	findRenameLocations(
		fileName: string,
		position: number,
		findInStrings: boolean,
		findInComments: boolean,
		preferences: UserPreferences,
	): readonly RenameLocation[] | undefined;
	findRenameLocations(
		fileName: string,
		position: number,
		findInStrings: boolean,
		findInComments: boolean,
		preferencesOrProvidePrefixAndSuffixTextForRename?: UserPreferences | boolean,
	): readonly RenameLocation[] | undefined {
		const args = [
			fileName,
			position,
			findInStrings,
			findInComments,
			preferencesOrProvidePrefixAndSuffixTextForRename,
		] as [string, number, boolean, boolean, UserPreferences];

		const prev = this.prevLangService.findRenameLocations(...args);
		const renameLocations = translateRenameLocations(
			this.litLupe.getRenameLocationsAtPosition(fileName, position),
		);

		if (!prev?.length) {
			return renameLocations;
		}
		if (!renameLocations.length) {
			return prev;
		}

		// TypeScript may return the same map key, or the whole template containing both tag names.
		const byFile = Map.groupBy(renameLocations, (edit) => edit.fileName);
		const disjoint = prev.filter(
			(edit) =>
				!byFile
					.get(edit.fileName)
					?.some((lit) => this.context.ts.textSpanOverlapsWith(edit.textSpan, lit.textSpan)),
		);
		return [...disjoint, ...renameLocations];
	}

	getRenameInfo(...args: Parameters<LanguageService['getRenameInfo']>): RenameInfo {
		const [fileName, position] = args;
		const result = this.litLupe.getRenameInfoAtPosition(fileName, position);
		return (
			(result && translateRenameInfo(result, this.context.ts)) ||
			this.prevLangService.getRenameInfo(...args)
		);
	}
}
