import { analyzeHTMLElement, analyzeSourceFile } from '@litlupe/web-component-analyzer';

import type {
	LitCompiler,
	LitCompilerOperation,
	CompilerFileInfo,
	CompilerNode,
} from './compiler-interface.js';
import type { LitLupeConfig } from './litlupe-config.js';
import type {
	LitLupeContext,
	LitLupeContextBaseOptions,
	LitLupePluginContextHandler,
} from './litlupe-context.js';

import { ALL_RULES } from '../rules/all-rules.js';
import { MAX_RUNNING_TIME_PER_OPERATION } from './constants.js';
import { getBuiltInHtmlCollection } from './data/get-built-in-html-collection.js';
import { getUserConfigHtmlCollection } from './data/get-user-config-html-collection.js';
import { isRuleDisabled, makeConfig } from './litlupe-config.js';
import { DefaultLitLupeLogger, LitLupeLoggerLevel } from './litlupe-logger.js';
import {
	convertAnalyzeResultToHtmlCollection,
	convertComponentDeclarationToHtmlTag,
} from './parse/convert-component-definitions-to-html-collection.js';
import {
	invalidateDependencies,
	parseDependencies,
} from './parse/parse-dependencies/parse-dependencies.js';
import { type PerfTracer, wrapCompilerOperation } from './perf-tracer.js';
import { RuleCollection } from './rule-collection.js';
import { DefaultAnalyzerDefinitionStore } from './store/definition-store/default-analyzer-definition-store.js';
import { DefaultAnalyzerDependencyStore } from './store/dependency-store/default-analyzer-dependency-store.js';
import { DefaultAnalyzerDocumentStore } from './store/document-store/default-analyzer-document-store.js';
import { DefaultAnalyzerHtmlStore } from './store/html-store/default-analyzer-html-store.js';
import { HtmlDataSourceKind } from './store/html-store/html-data-source-merged.js';
import {
	defaultCompiler,
	hostCancellationToken,
	throwCancellation,
} from './typescript6-compiler.js';

function reexportText(op: LitCompilerOperation, source: CompilerNode): string | undefined {
	const statements = op.nodes(source, 'statements');
	const exports = statements.filter(
		(node) =>
			op.is(node, 'ExportAssignment') ||
			(op.is(node, 'ExportDeclaration') &&
				!op
					.children(node)
					.some((child) => op.is(child, 'NamedExports') && !op.nodes(child, 'elements').length)),
	);
	if (!exports.length) {
		return;
	}
	// A local export can be redirected by changing its import or initializer.
	if (exports.some((node) => !op.node(node, 'moduleSpecifier'))) {
		exports.push(
			...statements.filter(
				(node) =>
					op.is(node, 'ImportDeclaration') ||
					op.is(node, 'ImportEqualsDeclaration') ||
					op.is(node, 'VariableStatement'),
			),
		);
	}
	return exports.map((node) => op.text(node)).join('\n');
}

export class DefaultLitLupeContext implements LitLupeContext {
	private defaultCompiler: LitCompiler | undefined;

	get compiler(): LitCompiler {
		const compiler = this.handler.compiler;
		if (compiler != null) {
			return compiler;
		}
		this.defaultCompiler ??= defaultCompiler(this.handler);
		return this.defaultCompiler;
	}

	private readonly fileContents = new Map<string, { text: string; reexports?: string }>();
	private domLibrary?: string;
	private incremental = false;
	private forceComponentRefresh = true;
	private readonly changedFiles = new Set<string>();

	/** The host supplies all changed Overlay/disk paths before analysis, including after cancellation. */
	invalidateFiles(fileNames: readonly string[] | undefined): void {
		this.incremental = fileNames != null;
		if (fileNames == null) {
			this.forceComponentRefresh = true;
			this.hasAnalyzedSubclassExtensions = false;
		} else {
			for (const fileName of fileNames) {
				this.changedFiles.add(fileName);
			}
		}
		invalidateDependencies(this, fileNames);
	}

	private activeOperation: LitCompilerOperation | undefined;

	get operation(): LitCompilerOperation {
		if (this.activeOperation == null) {
			throw new Error('No active compiler operation');
		}
		return this.activeOperation;
	}

	withOperation<T>(fileName: string, callback: () => T): T {
		return this.compiler.withOperation((operation) => {
			if (this.activeOperation != null) {
				throw new Error('Nested analyzer operation');
			}
			const tracer = this.tracer;
			this.activeOperation = tracer ? wrapCompilerOperation(operation, tracer) : operation;
			try {
				this.setContextBase({ fileName });
				return callback();
			} finally {
				this.activeOperation = undefined;
				this._currentFileName = undefined;
				this._currentCancellationToken = undefined;
			}
		});
	}

	protected hasAnalyzedSubclassExtensions = false;
	protected _config: LitLupeConfig = makeConfig({});

	get config(): LitLupeConfig {
		return this._config;
	}

	get recordTiming(): ((phase: string, milliseconds: number) => void) | undefined {
		return this.handler.recordTiming;
	}

	get tracer(): PerfTracer | undefined {
		return this.handler.tracer?.isActive ? this.handler.tracer : undefined;
	}

	private _currentStartTime = Date.now();
	private _currentTimeout = MAX_RUNNING_TIME_PER_OPERATION;

	get currentRunningTime(): number {
		return Date.now() - this._currentStartTime;
	}

	private _currentCancellationToken: { isCancellationRequested(): boolean } | undefined = undefined;
	private _hasRequestedCancellation = false;
	private _throwOnRequestedCancellation = false;

	get isCancellationRequested(): boolean {
		if (this.handler.isCancellationRequested?.()) {
			throwCancellation(this.handler);
		}
		if (this._hasRequestedCancellation) {
			return true;
		}

		if (this._currentCancellationToken == null) {
			// Never cancel if "cancellation token" is not present
			// This means that we are in a CLI context, and are willing to wait for the operation to finish for correctness reasons
			return false;
		}

		if (this._currentCancellationToken?.isCancellationRequested()) {
			if (!this._hasRequestedCancellation) {
				this.logger.error(
					'Cancelling current operation because project host has requested cancellation',
				);
			}

			this._hasRequestedCancellation = true;
		}

		if (this.currentRunningTime > this._currentTimeout) {
			if (!this._hasRequestedCancellation) {
				this.logger.error(
					`Cancelling current operation because it has been running for more than ${this._currentTimeout}ms (${this.currentRunningTime}ms)`,
				);
			}

			this._hasRequestedCancellation = true;
		}

		// Throw if necessary
		if (this._hasRequestedCancellation && this._throwOnRequestedCancellation) {
			throwCancellation(this.handler);
		}

		return this._hasRequestedCancellation;
	}

	private _currentFileName: string | undefined;

	get currentFileName(): string {
		if (this._currentFileName == null) {
			throw new Error('Current file is not set');
		}
		return this._currentFileName;
	}

	get currentFile(): CompilerFileInfo {
		if (this._currentFileName == null) {
			throw new Error('Current file is not set');
		}

		return this.operation.fileInfo(this.operation.sourceFile(this._currentFileName)!);
	}

	readonly htmlStore = new DefaultAnalyzerHtmlStore();
	readonly dependencyStore = new DefaultAnalyzerDependencyStore();
	readonly documentStore = new DefaultAnalyzerDocumentStore();
	readonly definitionStore = new DefaultAnalyzerDefinitionStore((collections) =>
		this.htmlStore.replaceCollections(collections, HtmlDataSourceKind.DECLARED),
	);
	readonly logger = new DefaultLitLupeLogger();

	private _rules: RuleCollection | undefined;

	get rules(): RuleCollection {
		if (this._rules == null) {
			this._rules = new RuleCollection();
			this._rules.push(...ALL_RULES);
		}

		return this._rules;
	}

	setContextBase({ fileName, timeout, throwOnCancellation }: LitLupeContextBaseOptions): void {
		this._currentFileName = fileName;
		this._currentStartTime = Date.now();
		this._currentTimeout = timeout ?? MAX_RUNNING_TIME_PER_OPERATION;
		this._currentCancellationToken = hostCancellationToken(this.handler);
		this._throwOnRequestedCancellation = throwOnCancellation ?? false;
		this._hasRequestedCancellation = false;
	}

	updateConfig(config: LitLupeConfig): void {
		this._config = config;

		this.logger.level = (() => {
			switch (config.logging) {
				case 'off':
					return LitLupeLoggerLevel.OFF;
				case 'error':
					return LitLupeLoggerLevel.ERROR;
				case 'warn':
					return LitLupeLoggerLevel.WARN;
				case 'debug':
					return LitLupeLoggerLevel.DEBUG;
				case 'verbose':
					return LitLupeLoggerLevel.VERBOSE;
				default:
					return LitLupeLoggerLevel.OFF;
			}
		})();

		// Replace all user data, including removed tags, attributes and events.
		const collection = getUserConfigHtmlCollection(config, this);
		this.htmlStore.replaceCollections([collection], HtmlDataSourceKind.USER);
	}

	updateDependencies(fileName: string): void {
		const tracer = this.tracer;
		if (!tracer) {
			this.findDependenciesInFile(fileName);
			return;
		}
		tracer.span('updateDependencies', 'analyzer', () => this.findDependenciesInFile(fileName), {
			file: tracer.sanitizePath(fileName),
		});
	}

	updateComponents(_fileName: string): void {
		const tracer = this.tracer;
		this.findInvalidatedComponents(tracer);
		if (!tracer) {
			this.definitionStore.refreshDeclarations();
			this.analyzeSubclassExtensions();
			return;
		}
		tracer.span('updateComponents.refreshDeclarations', 'analyzer', () =>
			this.definitionStore.refreshDeclarations(),
		);
		tracer.span('updateComponents.analyzeSubclassExtensions', 'analyzer', () =>
			this.analyzeSubclassExtensions(),
		);
	}

	constructor(protected readonly handler: LitLupePluginContextHandler) {
		// Add all HTML5 tags and attributes
		const builtInCollection = getBuiltInHtmlCollection(this);
		this.htmlStore.absorbCollection(builtInCollection, HtmlDataSourceKind.BUILT_IN);
	}

	private readonly pendingInvalidatedFiles = new Set<string>();

	private hasPendingComponentWork(): boolean {
		return !(
			this.incremental &&
			!this.forceComponentRefresh &&
			this.changedFiles.size === 0 &&
			this.pendingInvalidatedFiles.size === 0
		);
	}

	private findInvalidatedComponents(tracer?: PerfTracer) {
		if (!this.hasPendingComponentWork()) {
			return;
		}
		const startTime = Date.now();
		const reexportsChanged = this.collectComponentChangesPhase(tracer);
		const pending = this.pendingInvalidatedFiles;
		// During an edit the referenced export can disappear, leaving no declaration
		// edge to follow. Retry just the unresolved sites on the next source change.
		if (!pending.size && !reexportsChanged) {
			return;
		}
		this.queueRecheckFiles(reexportsChanged, tracer);
		const count = pending.size;
		this.analyzePendingComponents(count, tracer);
		this.logger.verbose(`Analyzed ${count - pending.size} files in ${Date.now() - startTime}ms`);
	}

	private collectComponentChangesPhase(tracer?: PerfTracer): boolean {
		const startUs = tracer?.nowUs();
		const reexportsChanged = this.collectComponentChanges();
		if (tracer && startUs != null) {
			tracer.complete('updateComponents.collectComponentChanges', 'analyzer', startUs, {
				queuedFiles: this.pendingInvalidatedFiles.size,
				reexportsChanged,
			});
		}
		return reexportsChanged;
	}

	private queueRecheckFiles(reexportsChanged: boolean, tracer?: PerfTracer): void {
		const pending = this.pendingInvalidatedFiles;
		const startUs = tracer?.nowUs();
		let recheckCount = 0;
		for (const file of this.definitionStore.filesToRecheck(reexportsChanged, this.domLibrary)) {
			if (!pending.has(file)) {
				recheckCount++;
			}
			pending.add(file);
		}
		if (tracer && startUs != null) {
			tracer.complete('updateComponents.filesToRecheck', 'analyzer', startUs, {
				recheckFiles: recheckCount,
				totalPending: pending.size,
			});
		}
	}

	private analyzePendingComponents(scannedFiles: number, tracer?: PerfTracer): void {
		const pending = this.pendingInvalidatedFiles;
		const startUs = tracer?.nowUs();
		let analyzed = 0;
		let cancelled = false;
		for (const fileName of pending) {
			if (this.isCancellationRequested) {
				cancelled = true;
				break;
			}
			const node = this.operation.sourceFile(fileName);
			if (node) {
				this.analyzeSingleComponentFile(fileName, this.operation.fileInfo(node), tracer);
				analyzed++;
				if (this.isCancellationRequested) {
					cancelled = true;
					break;
				}
			}
			pending.delete(fileName);
		}
		if (tracer && startUs != null) {
			tracer.complete('updateComponents.findComponentsInFile', 'analyzer', startUs, {
				scannedFiles,
				reanalyzedFiles: analyzed,
				cancelled,
			});
		}
	}

	private analyzeSingleComponentFile(
		fileName: string,
		file: CompilerFileInfo,
		tracer?: PerfTracer,
	): void {
		this.logger.debug(`Analyzing components in ${fileName}`);
		if (!tracer) {
			this.findComponentsInFile(file);
			return;
		}
		const fileStart = tracer.nowUs();
		this.findComponentsInFile(file);
		const fileEnd = tracer.nowUs();
		if ((fileEnd - fileStart) / 1000 >= tracer.slowFileAnalysisMs) {
			tracer.complete(
				'findComponentsInFile',
				'analyzer.file',
				fileStart,
				{ file: tracer.sanitizePath(fileName) },
				fileEnd,
			);
		}
	}

	// Collect dependencies against the previous snapshot before replacing any contributions.
	private collectComponentChanges() {
		const operation = this.operation;
		const present = new Set(
			operation.sourceFileNames?.() ??
				operation.sourceFiles().map((file) => operation.fileInfo(file).fileName),
		);
		let reexportsChanged = this.pruneComponentFiles(present);
		const candidates =
			this.incremental && !this.forceComponentRefresh
				? this.changedFiles.union(present.difference(this.fileContents))
				: present;
		for (const fileName of candidates) {
			const source = operation.sourceFile(fileName);
			if (source && this.queueComponentChange(source)) {
				reexportsChanged = true;
			}
		}
		this.changedFiles.clear();
		this.forceComponentRefresh = false;
		return reexportsChanged;
	}

	private queueComponentChange(source: CompilerNode): boolean {
		const op = this.operation;
		const { fileName, text, isDefaultLibrary } = op.fileInfo(source);
		const previous = this.fileContents.get(fileName);
		if (!this.forceComponentRefresh) {
			if (previous?.text === text) {
				return false;
			}
			this.invalidateDependents(fileName);
			if (!isDefaultLibrary) {
				this.invalidateAugmentations(source);
			}
		}
		const reexports = isDefaultLibrary ? undefined : reexportText(op, source);
		this.pendingInvalidatedFiles.add(fileName);
		// Track inputs when queued so undo after cancellation invalidates partially updated dependents.
		this.fileContents.set(fileName, { text, reexports });
		return !this.forceComponentRefresh && reexports !== previous?.reexports;
	}

	private pruneComponentFiles(present: ReadonlySet<string>) {
		let reexportsChanged = false;
		for (const [fileName, previous] of this.fileContents) {
			if (present.has(fileName)) {
				continue;
			}
			this.invalidateDependents(fileName);
			this.definitionStore.forgetAnalysisResultForFile({ fileName });
			if (fileName === this.domLibrary) {
				this.domLibrary = undefined;
				this.htmlStore.replaceCollections([], HtmlDataSourceKind.BUILT_IN_DECLARED);
				this.htmlStore.absorbSubclassExtension('HTMLElement', undefined);
				this.hasAnalyzedSubclassExtensions = false;
			}
			this.fileContents.delete(fileName);
			reexportsChanged ||= previous.reexports != null;
		}
		return reexportsChanged;
	}

	// A newly added interface has no previous file edge. Follow its merged
	// declarations back to components that already use the augmented class.
	private invalidateAugmentations(source: CompilerNode): void {
		const op = this.operation;
		for (const node of op.nodes(source, 'statements')) {
			if (op.is(node, 'ModuleDeclaration')) {
				const body = op.node(node, 'body');
				if (body) {
					this.invalidateAugmentations(body);
				}
				continue;
			}
			if (!op.is(node, 'InterfaceDeclaration')) {
				continue;
			}
			const name = op.node(node, 'name')!;
			// Tag maps already contribute per file. Following the merged symbol would
			// unnecessarily revisit every other map and the entire DOM library.
			if (['HTMLElementTagNameMap', 'ElementTagNameMap'].includes(op.text(name))) {
				continue;
			}
			const symbol = op.symbolAt(name);
			if (!symbol) {
				continue;
			}
			for (const declaration of op.declarations(symbol)) {
				this.invalidateDependents(op.location(declaration).fileName);
			}
		}
	}

	private invalidateDependents(fileName: string): void {
		for (const definition of this.definitionStore.getDefinitionsWithDeclarationInFile({
			fileName,
		})) {
			this.pendingInvalidatedFiles.add(definition.sourceFile.fileName);
		}
	}

	private findComponentsInFile(sourceFile: CompilerFileInfo) {
		const operation = this.operation;
		const { isDefaultLibrary, isExternalLibrary } = sourceFile;

		// Only analyzing specific default libs of interest can save us up to 500ms in startup time
		if (
			(isDefaultLibrary && sourceFile.fileName.match(/(lib\.dom\.d\.ts)/) == null) ||
			(isExternalLibrary && sourceFile.fileName.match(/(@types\/node)/) != null)
		) {
			return;
		}

		const analyzeResult = analyzeSourceFile(operation.sourceFile(sourceFile.fileName)!, operation, {
			config: {
				features: ['event', 'member', 'slot', 'csspart', 'cssproperty'],
				analyzeGlobalFeatures: !isDefaultLibrary, // Don't analyze global features in lib.dom.d.ts
				analyzeDefaultLib: true,
				analyzeDependencies: true,
				analyzeAllDeclarations: false,
				excludedDeclarationNames: ['HTMLElement'],
			},
		});

		const htmlCollection = convertAnalyzeResultToHtmlCollection(analyzeResult, {
			operation,
			addDeclarationPropertiesAsAttributes: isExternalLibrary,
		});
		if (this.isCancellationRequested) {
			return;
		}

		if (isDefaultLibrary) {
			this.domLibrary = sourceFile.fileName;
			this.htmlStore.replaceCollections([htmlCollection], HtmlDataSourceKind.BUILT_IN_DECLARED);
		}
		this.definitionStore.absorbAnalysisResult(
			sourceFile,
			analyzeResult,
			isDefaultLibrary ? undefined : htmlCollection,
		);
	}

	private analyzeSubclassExtensions() {
		if (this.hasAnalyzedSubclassExtensions) {
			return;
		}

		const result = analyzeHTMLElement(this.operation);
		if (result != null) {
			const extension = convertComponentDeclarationToHtmlTag(result, undefined, {
				operation: this.operation,
			});
			this.htmlStore.absorbSubclassExtension('HTMLElement', extension);
			this.hasAnalyzedSubclassExtensions = true;
		}
	}

	private findDependenciesInFile(fileName: string) {
		if (isRuleDisabled(this.config, 'no-missing-import')) {
			return;
		}

		// Build a graph of component dependencies
		const res = parseDependencies(fileName, this);
		this.dependencyStore.absorbComponentDefinitionsForFile({ fileName }, res);
	}
}
