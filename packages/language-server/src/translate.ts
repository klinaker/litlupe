import type {
	LitLupeConfig,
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

import type { CodeActionPlan, EditSources, RenamePlan } from './worker-protocol.js';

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
						uri: document.uri,
						range: rangeFromOffsets(document, target.range.start, target.range.end),
					},
				];
	});
}

export function translateCodeActions(
	plan: CodeActionPlan | null,
	documents: TextDocument[],
	versioned: boolean,
): CodeAction[] {
	if (!plan) {
		return [];
	}
	const { fixes, sources } = plan;
	const valid = validatedSources(sources, openByIdentity(documents));
	return fixes.flatMap((fix): CodeAction[] => {
		const documentForFile = editTargets(valid);
		const changes: Record<string, TextEdit[]> = {};
		for (const [fileName, actions] of Map.groupBy(fix.actions, (a) => a.fileName)) {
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
		const edit = workspaceEdit(changes, documents, versioned);
		return [{ title: fix.message, kind: CodeActionKind.QuickFix, edit }];
	});
}

export function renameWorkspaceEdit(
	plan: RenamePlan,
	newName: string,
	documents: TextDocument[],
	versioned: boolean,
): WorkspaceEdit | null {
	const open = openByIdentity(documents);
	// A second editor can hide a registration from the worker's entire rename plan.
	if (open.values().some((document) => document === null)) {
		return null;
	}
	const changes = translateRenameEdits(
		plan.locations,
		newName,
		editTargets(validatedSources(plan.sources, open)),
	);
	return Object.keys(changes).length ? workspaceEdit(changes, documents, versioned) : null;
}

type ValidatedSources = Map<string, { key: string; document: TextDocument }>;

function openByIdentity(documents: TextDocument[]) {
	const open = new Map<string, TextDocument | null>();
	for (const document of documents) {
		const file = filePathFromUri(document.uri);
		if (!file) {
			continue;
		}
		const key = fileIdentity(file);
		open.set(key, open.has(key) ? null : document);
	}
	return open;
}

// Recheck each source once after the worker replies. An open editor in any
// project takes precedence over disk, even when the old offsets still match.
function validatedSources(
	sources: EditSources,
	open: ReadonlyMap<string, TextDocument | null>,
): ValidatedSources {
	const valid: ValidatedSources = new Map();
	for (const [fileName, source] of sources) {
		const key = fileIdentity(fileName);
		const document = open.get(key);
		if (document === null || (document?.version ?? null) !== source.version) {
			continue;
		}
		const target = document ?? diskDocument(fileName);
		if (target?.getText() === source.text) {
			valid.set(fileName, { key, document: target });
		}
	}
	return valid;
}

export function diskDocument(fileName: string) {
	try {
		const text = readFileSync(fileName, 'utf8').replace(/^\uFEFF/, '');
		return TextDocument.create(pathToFileURL(fileName).href, 'typescript', 0, text);
	} catch {
		return undefined;
	}
}

// Each alternative fix has its own set of targets. Never merge edits from
// distinct compiler paths that resolve to the same physical file.
function editTargets(valid: ValidatedSources): DocumentForFile {
	const targets = new Set<string>();
	return (fileName) => {
		const target = valid.get(fileName);
		if (!target || targets.has(target.key)) {
			return undefined;
		}
		targets.add(target.key);
		return target.document;
	};
}

function workspaceEdit(
	changes: Record<string, TextEdit[]>,
	documents: TextDocument[],
	versioned: boolean,
): WorkspaceEdit {
	if (!versioned) {
		return { changes };
	}
	return {
		documentChanges: Object.entries(changes).map(([uri, edits]) => ({
			textDocument: { uri, version: documents.find((doc) => doc.uri === uri)?.version ?? null },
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
