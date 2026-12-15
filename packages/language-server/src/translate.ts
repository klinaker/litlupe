import type {
	LitLupeConfig,
	LitCodeFix,
	LitCompletion,
	LitCompletionDetails,
	LitDefinition,
	LitDiagnostic,
	LitQuickInfo,
	LitRenameLocation,
	LitTargetKind,
} from '@litlupe/analyzer';

import { DIAGNOSTIC_SOURCE, ruleIdCode } from '@litlupe/analyzer';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
	CodeAction,
	CodeActionKind,
	CompletionItem,
	CompletionItemKind,
	Diagnostic,
	DiagnosticSeverity,
	Hover,
	Location,
	MarkupKind,
	Position,
	Range,
	TextEdit,
	type WorkspaceEdit,
} from 'vscode-languageserver/node';

import type { RenamePlan } from './worker-protocol.js';

import { fileIdentity, filePathFromUri } from './project-config.js';

export type DocumentForFile = (fileName: string) => TextDocument | undefined;

export function translateDiagnostics(
	reports: LitDiagnostic[],
	document: TextDocument,
	config: LitLupeConfig,
): Diagnostic[] {
	return reports.map((report) => translateDiagnostic(report, document, config));
}

function translateDiagnostic(
	diagnostic: LitDiagnostic,
	document: TextDocument,
	config: LitLupeConfig,
): Diagnostic {
	return {
		range: rangeFromOffsets(document, diagnostic.location.start, diagnostic.location.end),
		severity:
			diagnostic.severity === 'error' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
		code: diagnostic.code ?? ruleIdCode(diagnostic.source),
		source: `${DIAGNOSTIC_SOURCE}(${diagnostic.source})`,
		message: diagnosticMessage(diagnostic, config),
	};
}

/**
 * Same visible text as ts-plugin's translate-diagnostics: message, optional fix hint, optional suggestion.
 */
function diagnosticMessage(diagnostic: LitDiagnostic, config: LitLupeConfig): string {
	let message = diagnostic.message;
	if (diagnostic.fixMessage != null) {
		message += ` ${diagnostic.fixMessage}`;
	}
	if (!config.dontShowSuggestions && diagnostic.suggestion != null) {
		message += `\n${diagnostic.suggestion}`;
	}
	return message;
}

export function translateCompletions(
	completions: LitCompletion[],
	document: TextDocument,
	uri: string,
	position: Position,
): CompletionItem[] {
	return completions.map((completion) => translateCompletion(completion, document, uri, position));
}

function translateCompletion(
	completion: LitCompletion,
	document: TextDocument,
	uri: string,
	position: Position,
): CompletionItem {
	const item: CompletionItem = {
		label: completion.name,
		kind: completionKind(completion),
		sortText: completion.sortText ?? sortTextForImportance(completion.importance),
		data: { uri, position, name: completion.name },
	};
	if (completion.range != null) {
		item.textEdit = TextEdit.replace(
			rangeFromOffsets(document, completion.range.start, completion.range.end),
			completion.insert,
		);
	} else {
		item.insertText = completion.insert;
	}
	const documentation = completion.documentation;
	if (documentation != null && documentation.length > 0) {
		item.documentation = { kind: MarkupKind.PlainText, value: documentation };
	}
	return item;
}

export function applyCompletionDetails(
	item: CompletionItem,
	details: LitCompletionDetails,
): CompletionItem {
	const next: CompletionItem = { ...item, detail: details.primaryInfo };
	if (details.secondaryInfo != null && details.secondaryInfo.length > 0) {
		next.documentation = {
			kind: MarkupKind.PlainText,
			value: details.secondaryInfo,
		};
	}
	return next;
}

function completionKind(completion: LitCompletion): CompletionItemKind {
	if (completion.kindModifiers === 'color') {
		return CompletionItemKind.Color;
	}
	return targetKind(completion.kind);
}

function targetKind(kind: LitTargetKind): CompletionItemKind {
	switch (kind) {
		case 'memberFunctionElement':
		case 'functionElement':
			return CompletionItemKind.Function;
		case 'constructorImplementationElement':
			return CompletionItemKind.Constructor;
		case 'variableElement':
			return CompletionItemKind.Variable;
		case 'classElement':
			return CompletionItemKind.Class;
		case 'interfaceElement':
			return CompletionItemKind.Interface;
		case 'moduleElement':
			return CompletionItemKind.Module;
		case 'memberVariableElement':
		case 'member':
			return CompletionItemKind.Field;
		case 'constElement':
			return CompletionItemKind.Constant;
		case 'enumElement':
			return CompletionItemKind.Enum;
		case 'keyword':
			return CompletionItemKind.Keyword;
		case 'alias':
			return CompletionItemKind.Reference;
		case 'label':
		case 'unknown':
			return CompletionItemKind.Text;
	}
}

function sortTextForImportance(importance: LitCompletion['importance']): string {
	switch (importance) {
		case 'high':
			return '0';
		case 'medium':
			return '1';
		default:
			return '2';
	}
}

export function translateHover(info: LitQuickInfo, document: TextDocument): Hover {
	const value =
		info.secondaryInfo == null ? info.primaryInfo : `${info.primaryInfo}\n${info.secondaryInfo}`;
	return {
		contents: { kind: MarkupKind.PlainText, value },
		range: rangeFromOffsets(document, info.range.start, info.range.end),
	};
}

export function translateDefinition(
	definition: LitDefinition,
	documentForFile: DocumentForFile,
): Location[] {
	return definition.targets.flatMap((target) => {
		const document = documentForFile(target.fileName);
		return document == null
			? []
			: [
					{
						uri: pathToFileURL(target.fileName).href,
						range: rangeFromOffsets(document, target.range.start, target.range.end),
					},
				];
	});
}

export function translateCodeActions(
	fixes: LitCodeFix[],
	defaultFileName: string,
	documentForFile: DocumentForFile,
	versionForUri?: (uri: string) => number | null,
): CodeAction[] {
	return fixes.flatMap((fix): CodeAction[] => {
		const changes: Record<string, TextEdit[]> = {};
		for (const [fileName, actions] of Map.groupBy(
			fix.actions,
			(a) => a.fileName ?? defaultFileName,
		)) {
			const document = documentForFile(fileName);
			if (document == null) {
				return [];
			}
			const edits = (changes[document.uri] ??= []);
			for (const {
				range: { start, end },
				newText,
			} of actions) {
				if (start < 0 || end < start || end > document.getText().length) {
					return [];
				}
				edits.push(TextEdit.replace(rangeFromOffsets(document, start, end), newText));
			}
		}
		const edit = workspaceEdit(changes, versionForUri);
		return [{ title: fix.message, kind: CodeActionKind.QuickFix, edit }];
	});
}

// Validate after the worker replies. An open editor in another project takes precedence
// over disk, even when the expected tag also happens to be present at the old offsets.
export function renameWorkspaceEdit(
	plan: RenamePlan,
	newName: string,
	documents: TextDocument[],
	versioned: boolean,
): WorkspaceEdit | null {
	const open = new Map<string, TextDocument>();
	for (const document of documents) {
		const file = filePathFromUri(document.uri);
		if (!file) {
			continue;
		}
		const key = fileIdentity(file);
		if (open.has(key)) {
			return null;
		}
		open.set(key, document);
	}
	const targets = new Set<string>();
	const changes = translateRenameEdits(plan.locations, newName, (fileName) => {
		const source = plan.sources.get(fileName);
		const key = fileIdentity(fileName);
		if (targets.has(key)) {
			return undefined;
		}
		targets.add(key);
		const document = open.get(key);
		if (!source || (document?.version ?? null) !== source.version) {
			return undefined;
		}
		if (document) {
			return document.getText() === source.text ? document : undefined;
		}
		try {
			const text = readFileSync(fileName, 'utf8').replace(/^\uFEFF/, '');
			return text === source.text
				? TextDocument.create(pathToFileURL(fileName).href, 'typescript', 0, text)
				: undefined;
		} catch {
			return undefined;
		}
	});
	if (!Object.keys(changes).length) {
		return null;
	}
	return workspaceEdit(
		changes,
		versioned ? (uri) => documents.find((doc) => doc.uri === uri)?.version ?? null : undefined,
	);
}

function workspaceEdit(
	changes: Record<string, TextEdit[]>,
	versionForUri?: (uri: string) => number | null,
): WorkspaceEdit {
	if (!versionForUri) {
		return { changes };
	}
	return {
		documentChanges: Object.entries(changes).map(([uri, edits]) => ({
			textDocument: { uri, version: versionForUri(uri) },
			edits,
		})),
	};
}

export function translateRenameEdits(
	locations: LitRenameLocation[],
	newName: string,
	documentForFile: DocumentForFile,
): Record<string, TextEdit[]> {
	const changes: Record<string, TextEdit[]> = {};
	for (const [fileName, edits] of Map.groupBy(locations, (location) => location.fileName)) {
		const document = documentForFile(fileName);
		if (document == null) {
			return {};
		}
		const changesForUri = (changes[document.uri] ??= []);
		for (const { range, prefixText, suffixText } of edits) {
			if (range.start < 0 || range.end <= range.start || range.end > document.getText().length) {
				return {};
			}
			changesForUri.push(
				TextEdit.replace(
					rangeFromOffsets(document, range.start, range.end),
					`${prefixText ?? ''}${newName}${suffixText ?? ''}`,
				),
			);
		}
	}
	return changes;
}

export function rangeFromOffsets(document: TextDocument, start: number, end: number): Range {
	return { start: document.positionAt(start), end: document.positionAt(end) };
}
