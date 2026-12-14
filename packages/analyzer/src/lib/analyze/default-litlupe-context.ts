import { analyzeHTMLElement, analyzeSourceFile } from '@litlupe/web-component-analyzer';

import type { LitCompiler, LitCompilerOperation, CompilerFileInfo } from './compiler-interface.js';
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

	private readonly fileContents = new Map<string, string>();
	private incremental = false;
	private componentIndexInitialized = false;
	private forceComponentRefresh = false;
	private readonly changedFiles = new Set<string>();

	/** The host supplies all changed Overlay/disk paths before analysis, including after cancellation. */
	invalidateFiles(fileNames: readonly string[] | undefined): void {
		this.incremental = fileNames != null;
		if (fileNames == null) {
			this.componentIndexInitialized = false;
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
			this.activeOperation = operation;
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
	readonly definitionStore = new DefaultAnalyzerDefinitionStore();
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

		// Add user configured HTML5 collection
		const collection = getUserConfigHtmlCollection(config, this);
		this.htmlStore.absorbCollection(collection, HtmlDataSourceKind.USER);
	}

	updateDependencies(fileName: string): void {
		this.findDependenciesInFile(fileName);
	}

	updateComponents(_fileName: string): void {
		this.findInvalidatedComponents();
		this.analyzeSubclassExtensions();
	}

	constructor(protected readonly handler: LitLupePluginContextHandler) {
		// Add all HTML5 tags and attributes
		const builtInCollection = getBuiltInHtmlCollection(this);
		this.htmlStore.absorbCollection(builtInCollection, HtmlDataSourceKind.BUILT_IN);
	}

	private readonly pendingInvalidatedFiles = new Set<string>();

	private findInvalidatedComponents() {
		if (
			this.incremental &&
			this.componentIndexInitialized &&
			this.changedFiles.size === 0 &&
			this.pendingInvalidatedFiles.size === 0
		) {
			return;
		}
		const startTime = Date.now();

		const seenFiles = new Set<string>();
		const invalidatedFiles = this.pendingInvalidatedFiles;

		const getRunningTime = () => {
			return Date.now() - startTime;
		};

		// Find components in all changed files
		const operation = this.operation;
		const present = new Set(
			operation.sourceFileNames?.() ??
				operation.sourceFiles().map((file) => operation.fileInfo(file).fileName),
		);
		for (const fileName of this.fileContents.keys()) {
			if (!present.has(fileName)) {
				this.invalidateDependents(fileName);
				this.forgetComponents(fileName);
				this.fileContents.delete(fileName);
			}
		}
		const candidates =
			this.incremental && this.componentIndexInitialized ? this.changedFiles : present;
		for (const fileName of present) {
			if (!this.fileContents.has(fileName)) {
				candidates.add(fileName);
			}
		}
		for (const fileName of candidates) {
			const sourceNode = operation.sourceFile(fileName);
			if (sourceNode == null) {
				this.changedFiles.delete(fileName);
				continue;
			}
			const sourceFile = operation.fileInfo(sourceNode);
			if (
				!this.forceComponentRefresh &&
				this.fileContents.get(sourceFile.fileName) === sourceFile.text
			) {
				this.changedFiles.delete(sourceFile.fileName);
				continue;
			}
			if (this.isCancellationRequested) {
				break;
			}

			seenFiles.add(sourceFile.fileName);

			// All components definitions that use this file must be invidalited
			this.definitionStore.getDefinitionsWithDeclarationInFile(sourceFile).forEach((definition) => {
				const sf = operation.sourceFile(definition.sourceFile.fileName);
				if (sf != null) {
					invalidatedFiles.add(definition.sourceFile.fileName);
				}
			});

			this.logger.debug(
				`Analyzing components in ${sourceFile.fileName} (changed) (${getRunningTime()}ms total)`,
			);
			this.findComponentsInFile(sourceFile.fileName);
			if (this.isCancellationRequested) {
				break;
			}
			this.fileContents.set(sourceFile.fileName, sourceFile.text);
			this.changedFiles.delete(sourceFile.fileName);
		}
		if (!this.isCancellationRequested) {
			this.componentIndexInitialized = true;
			this.forceComponentRefresh = false;
		}

		const invalidatedCount = invalidatedFiles.size;
		for (const fileName of invalidatedFiles) {
			const node = operation.sourceFile(fileName);
			const sourceFile = node == null ? undefined : operation.fileInfo(node);
			if (sourceFile == null) {
				invalidatedFiles.delete(fileName);
				continue;
			}
			if (this.isCancellationRequested) {
				break;
			}

			if (!seenFiles.has(sourceFile.fileName)) {
				seenFiles.add(sourceFile.fileName);

				this.logger.debug(
					`Analyzing components in ${sourceFile.fileName} (invalidated) (${getRunningTime()}ms total)`,
				);
				this.findComponentsInFile(sourceFile.fileName);
				if (this.isCancellationRequested) {
					break;
				}
				this.fileContents.set(sourceFile.fileName, sourceFile.text);
			}
			invalidatedFiles.delete(fileName);
		}

		this.logger.verbose(
			`Analyzed ${seenFiles.size} files (${invalidatedCount} invalidated) in ${getRunningTime()}ms`,
		);
	}

	private invalidateDependents(fileName: string): void {
		for (const definition of this.definitionStore.getDefinitionsWithDeclarationInFile({
			fileName,
		})) {
			this.pendingInvalidatedFiles.add(definition.sourceFile.fileName);
		}
	}

	private forgetComponents(fileName: string): void {
		const existingResult = this.definitionStore.getAnalysisResultForFile({ fileName });
		if (existingResult == null) {
			return;
		}
		const global = existingResult.globalFeatures;
		this.htmlStore.forgetCollection(
			{
				tags: existingResult.componentDefinitions.map((d) => d.tagName),
				global: {
					events: global?.events.map((e) => e.name),
					slots: global?.slots.map((s) => s.name || ''),
					cssParts: global?.cssParts.map((s) => s.name || ''),
					cssProperties: global?.cssProperties.map((s) => s.name || ''),
					attributes: global?.members
						.filter((m) => m.kind === 'attribute')
						.map((m) => m.attrName || ''),
					properties: global?.members
						.filter((m) => m.kind === 'property')
						.map((m) => m.propName || ''),
				},
			},
			fileName.endsWith('lib.dom.d.ts')
				? HtmlDataSourceKind.BUILT_IN_DECLARED
				: HtmlDataSourceKind.DECLARED,
		);
		this.definitionStore.forgetAnalysisResultForFile({ fileName });
	}

	private findComponentsInFile(fileName: string) {
		const operation = this.operation;
		const sourceFile = operation.fileInfo(operation.sourceFile(fileName)!);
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

		const reg = isDefaultLibrary
			? HtmlDataSourceKind.BUILT_IN_DECLARED
			: HtmlDataSourceKind.DECLARED;

		const htmlCollection = convertAnalyzeResultToHtmlCollection(analyzeResult, {
			operation,
			addDeclarationPropertiesAsAttributes: isExternalLibrary,
		});
		if (this.isCancellationRequested) {
			return;
		}

		// Forget
		const existingResult = this.definitionStore.getAnalysisResultForFile(sourceFile);
		if (existingResult != null) {
			this.htmlStore.forgetCollection(
				{
					tags: existingResult.componentDefinitions.map((d) => d.tagName),
					global: {
						events: existingResult.globalFeatures?.events.map((e) => e.name),
						slots: existingResult.globalFeatures?.slots.map((s) => s.name || ''),
						cssParts: existingResult.globalFeatures?.cssParts.map((s) => s.name || ''),
						cssProperties: existingResult.globalFeatures?.cssProperties.map((s) => s.name || ''),
						attributes: existingResult.globalFeatures?.members
							.filter((m) => m.kind === 'attribute')
							.map((m) => m.attrName || ''),
						properties: existingResult.globalFeatures?.members
							.filter((m) => m.kind === 'property')
							.map((m) => m.propName || ''),
					},
				},
				reg,
			);
			this.definitionStore.forgetAnalysisResultForFile(sourceFile);
		}

		// Absorb
		this.definitionStore.absorbAnalysisResult(sourceFile, analyzeResult);
		this.htmlStore.absorbCollection(htmlCollection, reg);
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
