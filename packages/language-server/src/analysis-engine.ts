import type { LitLupeConfig, LitLupePluginContextHandler, PerfTracer } from '@litlupe/analyzer';
import type { ProjectOptions } from '@litlupe/analyzer/config';
import type {
	CodeActionParams,
	CompletionParams,
	CompletionItem,
	DefinitionParams,
	FileEvent,
	HoverParams,
	RenameParams,
} from 'vscode-languageserver/node';

import { DefaultLitLupeContext, LitLupe, makeConfig } from '@litlupe/analyzer';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bundledTypeScript from 'typescript';
import { TextDocument } from 'vscode-languageserver-textdocument';

import type { CompilerBackendSetting } from './compiler-backend.js';
import type {
	Operation,
	DocumentSnapshot,
	RenamePlan,
	CodeActionPlan,
	EditSources,
} from './worker-protocol.js';

import { analyzerConfig } from './compiler-backend.js';
import { ProjectCompilerBackend } from './project-compiler-backend.js';
import { asRecord, customHtmlDataFiles, fileIdentity, filePathFromUri } from './project-config.js';
import {
	applyCompletionDetails,
	diskDocument,
	translateCompletions,
	translateDefinition,
	translateDiagnostics,
	translateHover,
} from './translate.js';

export class AnalysisEngine {
	private readonly backend: ProjectCompilerBackend;
	private context: DefaultLitLupeContext;
	private analyzer: LitLupe;
	private config: LitLupeConfig = makeConfig({});
	// Key overlays by compiler input, but keep the editor URI on the document for LSP results.
	private readonly documents = new Map<string, TextDocument>();
	private cancelled: () => boolean = () => false;
	private configKey = '';
	private timings: Record<string, number> = {};
	private incrementalBackend = false;

	constructor(
		configFile: string,
		onDiskChange: (file: string) => void,
		setting: CompilerBackendSetting = 'automatic',
		fallback: (reason: string) => void = () => {},
		backendFailed: (reason: string) => void = () => {},
		private readonly tracer?: PerfTracer,
	) {
		this.backend = new ProjectCompilerBackend(
			configFile,
			setting,
			onDiskChange,
			fallback,
			backendFailed,
		);
		this.context = this.createContext();
		this.analyzer = new LitLupe(this.context);
	}

	get inputs() {
		return this.backend.inputs;
	}

	get backendKind() {
		return this.backend.kind;
	}

	get childPid() {
		return this.backend.childPid;
	}

	private createContext(): DefaultLitLupeContext {
		const handler: LitLupePluginContextHandler = {
			compiler: this.backend.compiler,
			// Keep cancellation exceptions recognizable across separately installed TypeScript modules.
			ts: bundledTypeScript,
			isCancellationRequested: () => this.cancelled(),
			recordTiming: (phase, ms) => {
				this.timings[phase] = (this.timings[phase] ?? 0) + ms;
			},
			tracer: this.tracer,
		};
		const context = new DefaultLitLupeContext(handler);
		context.updateConfig(this.config);
		for (const method of ['updateComponents', 'updateDependencies'] as const) {
			const original = context[method].bind(context);
			context[method] = (file) => {
				const start = performance.now();
				try {
					return original(file);
				} finally {
					this.timings[method] = (this.timings[method] ?? 0) + performance.now() - start;
				}
			};
		}
		return context;
	}

	private synchronize(documents: DocumentSnapshot[], incremental: boolean) {
		const overlays = new Map<string, string | null>();
		const changedFiles: string[] = [];
		if (!incremental) {
			const current = new Set(documents.map((document) => document.inputUri ?? document.uri));
			for (const uri of this.documents.keys()) {
				if (!current.has(uri)) {
					overlays.set(fileURLToPath(uri), null);
					changedFiles.push(fileURLToPath(uri));
					this.documents.delete(uri);
				}
			}
		}
		for (const document of documents) {
			const input = document.inputUri ?? document.uri;
			if (this.documents.get(input)?.getText() !== document.text) {
				changedFiles.push(fileURLToPath(input));
			}
			this.documents.set(
				input,
				TextDocument.create(document.uri, document.languageId, document.version, document.text),
			);
		}
		// A config rejection can switch to a fresh backend during this operation.
		// It needs the complete current set, including unchanged unsaved peers.
		for (const [input, document] of this.documents) {
			overlays.set(fileURLToPath(input), document.getText());
		}
		return { overlays, changedFiles };
	}

	run(
		operation: Operation,
		params: unknown,
		documents: DocumentSnapshot[],
		config: ProjectOptions,
		cancelled: () => boolean,
		changes?: readonly FileEvent[],
		incremental = false,
	): unknown {
		this.cancelled = cancelled;
		this.timings = {};
		const tracer = this.tracer?.isActive ? this.tracer : undefined;
		this.syncConfig(config, changes, tracer);
		const { overlays, changedFiles } = this.syncOverlays(documents, incremental, tracer);
		const start = performance.now();
		const snapshotStartUs = tracer?.nowUs();
		const onSnapshotReady = tracer
			? () => {
					tracer.complete('sync.compiler.snapshotUpdate', 'sync', snapshotStartUs!, {
						backend: this.backend.kind,
					});
				}
			: undefined;
		return this.backend.withSnapshot(
			overlays,
			() => {
				this.invalidateCompilerFiles(changedFiles, changes, tracer);
				this.timings.synchronize = performance.now() - start;
				try {
					if (cancelled()) {
						throw new bundledTypeScript.OperationCanceledException();
					}
					return tracer
						? tracer.span(`analysis.${operation}`, 'analysis', () =>
								this.executeOperation(operation, params),
							)
						: this.executeOperation(operation, params);
				} finally {
					if (this.config.logging !== 'off' || process.env.LITLUPE_PERFORMANCE === '1') {
						console.debug(
							'Lit performance ' +
								JSON.stringify({
									operation,
									backend: this.backend.kind,
									...this.timings,
									total: performance.now() - start,
									memory: process.memoryUsage(),
								}),
						);
					}
				}
			},
			changes,
			onSnapshotReady,
		);
	}

	private syncConfig(
		config: ProjectOptions,
		changes: readonly FileEvent[] | undefined,
		tracer: PerfTracer | undefined,
	): void {
		const configKey = JSON.stringify(config);
		const dataChanged =
			changes?.length &&
			customHtmlDataFiles(config).some((file) =>
				changes.some(({ uri }) => filePathFromUri(uri) === file),
			);
		if (configKey === this.configKey && !dataChanged) {
			return;
		}
		const apply = () => {
			this.config = makeConfig(analyzerConfig(config));
			this.context.updateConfig(this.config);
			this.configKey = configKey;
		};
		if (tracer) {
			tracer.span('sync.configUpdate', 'sync', apply, { dataChanged: Boolean(dataChanged) });
		} else {
			apply();
		}
	}

	private syncOverlays(
		documents: DocumentSnapshot[],
		incremental: boolean,
		tracer: PerfTracer | undefined,
	) {
		if (!tracer) {
			return this.synchronize(documents, incremental);
		}
		const startUs = tracer.nowUs();
		const result = this.synchronize(documents, incremental);
		let payloadBytes = 0;
		for (const doc of documents) {
			payloadBytes += doc.text.length;
		}
		tracer.complete('sync.overlaySync', 'sync', startUs, {
			incremental,
			docCount: documents.length,
			changedFileCount: result.changedFiles.length,
			payloadBytes,
		});
		return result;
	}

	private invalidateCompilerFiles(
		changedFiles: readonly string[],
		changes: readonly FileEvent[] | undefined,
		tracer: PerfTracer | undefined,
	): void {
		const startUs = tracer?.nowUs();
		let reset = false;
		let fileCount = 0;
		if (this.backend.kind === 'typescript71') {
			const fileChanges = (changes ?? [])
				.map((change) => ({ change, file: filePathFromUri(change.uri) }))
				.filter((entry): entry is { change: FileEvent; file: string } => entry.file != null);
			reset = fileChanges.some(({ change, file }) => change.type !== 2 || /\.jsonc?$/i.test(file));
			const files = reset ? undefined : [...changedFiles, ...fileChanges.map(({ file }) => file)];
			fileCount = files?.length ?? 0;
			this.context.invalidateFiles(files);
			this.incrementalBackend = true;
		} else if (this.incrementalBackend) {
			reset = true;
			this.context.invalidateFiles(undefined);
			this.incrementalBackend = false;
		}
		if (tracer && startUs != null) {
			tracer.complete('sync.invalidateFiles', 'sync', startUs, { reset, fileCount });
		}
	}

	private executeOperation(operation: Operation, params: unknown): unknown {
		switch (operation) {
			case 'diagnostics':
				return this.diagnostics((params as { uri: string }).uri);
			case 'completion':
				return this.completion(params as CompletionParams);
			case 'resolve':
				return this.resolve(params as CompletionItem);
			case 'hover':
				return this.hover(params as HoverParams);
			case 'definition':
				return this.definition(params as DefinitionParams);
			case 'rename':
				return this.rename(params as RenameParams);
			case 'codeAction':
				return this.codeAction(params as CodeActionParams);
		}
	}

	dispose(): void {
		this.backend.dispose();
	}

	private openedFile(uri: string) {
		const document = this.documents.get(uri);
		if (document?.uri !== uri || this.config.disable) {
			return undefined;
		}
		// The nearest config can exclude the editor path but import a symlink to it.
		return this.backend.compiler.withOperation((op) => {
			const fileName = fileURLToPath(uri);
			if (op.sourceFile(fileName)) {
				return { document, fileName };
			}
			for (const [input, overlay] of this.documents) {
				if (input !== uri && overlay.uri === uri && op.sourceFile(fileURLToPath(input))) {
					return { document, fileName: fileURLToPath(input) };
				}
			}
			return undefined;
		});
	}

	private documentForFile(fileName: string): TextDocument | undefined {
		const uri = pathToFileURL(fileName).href;
		const opened =
			this.documents.get(uri) ??
			Array.from(this.documents.values()).find(
				(doc) => pathToFileURL(fileURLToPath(doc.uri)).href === uri,
			);
		const text = this.backend.compiler.withOperation((operation) => {
			const file = operation.sourceFile(fileName);
			return file == null ? undefined : operation.fileInfo(file).text;
		});
		if (opened != null) {
			// A version is only meaningful for offsets computed against that exact text.
			return opened.getText() === text ? opened : undefined;
		}
		if (text != null) {
			return TextDocument.create(uri, 'typescript', 0, text);
		}
		return diskDocument(fileName);
	}

	private diagnostics(uri: string) {
		const opened = this.openedFile(uri);
		return opened == null
			? []
			: translateDiagnostics(
					this.analyzer.getDiagnosticsInFile(opened.fileName),
					opened.document,
					this.config,
				);
	}

	private codeAction(params: CodeActionParams): CodeActionPlan | null {
		const opened = this.openedFile(params.textDocument.uri);
		if (opened == null) {
			return null;
		}
		const fixes = this.analyzer.getCodeFixesAtPositionRange(opened.fileName, {
			start: opened.document.offsetAt(params.range.start),
			end: opened.document.offsetAt(params.range.end),
		});
		if (!fixes.length) {
			return null;
		}
		const files = fixes.flatMap((fix) => fix.actions.map((action) => action.fileName));
		return { fixes, sources: this.editSources(files) };
	}

	private completion(params: CompletionParams) {
		const opened = this.openedFile(params.textDocument.uri);
		if (opened == null) {
			return { isIncomplete: false, items: [] };
		}
		const completions = this.analyzer.getCompletionsAtPosition(
			opened.fileName,
			opened.document.offsetAt(params.position),
		);
		if (completions == null || completions.length === 0) {
			return { isIncomplete: false, items: [] };
		}
		return {
			isIncomplete: false,
			items: translateCompletions(
				completions,
				opened.document,
				params.textDocument.uri,
				params.position,
			).map((item) => ({
				...item,
				data: { ...item.data, version: opened.document.version },
			})),
		};
	}

	private resolve(item: CompletionItem) {
		const data = completionData(item.data);
		if (data == null) {
			return item;
		}
		const opened = this.openedFile(data.uri);
		if (opened == null) {
			return item;
		}
		const details = this.analyzer.getCompletionDetailsAtPosition(
			opened.fileName,
			opened.document.offsetAt(data.position),
			data.name,
		);
		return details == null ? item : applyCompletionDetails(item, details);
	}

	private hover(params: HoverParams) {
		const opened = this.openedFile(params.textDocument.uri);
		if (opened == null) {
			return null;
		}
		const info = this.analyzer.getQuickInfoAtPosition(
			opened.fileName,
			opened.document.offsetAt(params.position),
		);
		return info == null ? null : translateHover(info, opened.document);
	}

	private definition(params: DefinitionParams) {
		const opened = this.openedFile(params.textDocument.uri);
		if (opened == null) {
			return null;
		}
		const definition = this.analyzer.getDefinitionAtPosition(
			opened.fileName,
			opened.document.offsetAt(params.position),
		);
		if (definition == null || definition.targets.length === 0) {
			return null;
		}
		return translateDefinition(definition, (fileName) => this.documentForFile(fileName));
	}

	private rename(params: RenameParams): RenamePlan | null {
		if (
			typeof params.newName !== 'string' ||
			!/^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/.test(params.newName) ||
			reservedTagNames.has(params.newName)
		) {
			return null;
		}
		const opened = this.openedFile(params.textDocument.uri);
		if (opened == null) {
			return null;
		}
		const locations = this.analyzer.getRenameLocationsAtPosition(
			opened.fileName,
			opened.document.offsetAt(params.position),
			params.newName,
		);
		if (!locations.length) {
			return null;
		}
		return { locations, sources: this.editSources(locations.map((location) => location.fileName)) };
	}

	// Capture the exact compiler text underlying the offsets. The server validates
	// each complete edit against all open buffers and disk after the worker replies.
	private editSources(files: string[]): EditSources {
		return this.backend.compiler.withOperation((operation) => {
			const versions = new Map(
				Array.from(this.documents.values(), (doc) => [
					fileIdentity(fileURLToPath(doc.uri)),
					doc.version,
				]),
			);
			const sources: EditSources = new Map();
			for (const fileName of new Set(files)) {
				const file = operation.sourceFile(fileName);
				if (!file) {
					continue;
				}
				sources.set(fileName, {
					text: operation.fileInfo(file).text,
					version: versions.get(fileIdentity(fileName)) ?? null,
				});
			}
			return sources;
		});
	}
}

// Keep direct LSP requests consistent with the IntelliJ rename dialog.
const reservedTagNames = new Set([
	'annotation-xml',
	'color-profile',
	'font-face',
	'font-face-src',
	'font-face-uri',
	'font-face-format',
	'font-face-name',
	'missing-glyph',
]);

function completionData(
	value: unknown,
): { uri: string; position: { line: number; character: number }; name: string } | undefined {
	const record = asRecord(value);
	if (record == null || typeof record.uri !== 'string' || typeof record.name !== 'string') {
		return undefined;
	}
	const position = asRecord(record.position);
	if (
		position == null ||
		typeof position.line !== 'number' ||
		typeof position.character !== 'number'
	) {
		return undefined;
	}
	return {
		uri: record.uri,
		position: { line: position.line, character: position.character },
		name: record.name,
	};
}
