import type { LitCompiler, LitCompilerOperation, CompilerFileInfo } from './compiler-interface.js';
import type { LitLupeConfig } from './litlupe-config.js';
import type { LitLupeLogger } from './litlupe-logger.js';
import type { PerfTracer } from './perf-tracer.js';
import type { RuleCollection } from './rule-collection.js';
import type { AnalyzerDefinitionStore } from './store/analyzer-definition-store.js';
import type { AnalyzerDependencyStore } from './store/analyzer-dependency-store.js';
import type { AnalyzerDocumentStore } from './store/analyzer-document-store.js';
import type { AnalyzerHtmlStore } from './store/analyzer-html-store.js';
import type { NativeHostHandler } from './typescript6-compiler.js';

export interface LitLupeContext {
	readonly compiler: LitCompiler;
	readonly operation: LitCompilerOperation;
	withOperation<T>(fileName: string, callback: () => T): T;
	readonly config: LitLupeConfig;

	// Stores
	readonly htmlStore: AnalyzerHtmlStore;
	readonly dependencyStore: AnalyzerDependencyStore;
	readonly documentStore: AnalyzerDocumentStore;
	readonly definitionStore: AnalyzerDefinitionStore;

	readonly logger: LitLupeLogger;
	readonly rules: RuleCollection;

	readonly currentFile: CompilerFileInfo;
	readonly currentFileName: string;
	readonly currentRunningTime: number;
	readonly isCancellationRequested: boolean;
	readonly recordTiming?: (phase: string, milliseconds: number) => void;
	readonly tracer?: PerfTracer;

	updateConfig(config: LitLupeConfig): void;
	updateDependencies(fileName: string): void;
	updateComponents(fileName: string): void;

	setContextBase(contextBase: LitLupeContextBaseOptions): void;
}

export interface LitLupeContextBaseOptions {
	fileName: string | undefined;
	timeout?: number;
	throwOnCancellation?: boolean;
}

export interface LitLupePluginContextHandler extends NativeHostHandler {
	/** Optional Compiler backend; existing plugin hosts default to TypeScript 6. */
	compiler?: LitCompiler;
	/** Optional cooperative cancellation for standalone hosts. */
	isCancellationRequested?(): boolean;
	/** Optional aggregate instrumentation; omitted by normal hosts. */
	recordTiming?(phase: string, milliseconds: number): void;
	/** Optional performance tracer; omitted or inactive on normal runs. */
	tracer?: PerfTracer;
}
