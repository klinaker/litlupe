import type { LitCodeFix, LitRenameLocation } from '@litlupe/analyzer';
import type { ProjectOptions } from '@litlupe/analyzer/config';
import type { FileEvent } from 'vscode-languageserver/node';

export type Operation =
	| 'diagnostics'
	| 'completion'
	| 'resolve'
	| 'hover'
	| 'definition'
	| 'rename'
	| 'codeAction';

export interface DocumentSnapshot {
	uri: string;
	/** Compiler path when the importing project uses a symlink to the editor document. */
	inputUri?: string;
	version: number;
	languageId: string;
	text: string;
}

export type EditSources = Map<string, { text: string; version: number | null }>;

export interface CodeActionPlan {
	fixes: LitCodeFix[];
	sources: EditSources;
}

export interface RenamePlan {
	locations: LitRenameLocation[];
	sources: EditSources;
}

export interface TraceControlConfig {
	dir?: string;
	rollingWindowMs?: number;
	rootDir?: string;
	hashPaths?: boolean;
}

export type WorkerControl =
	| { type: 'dispose' }
	| { type: 'tracing'; action: 'configure'; config: TraceControlConfig; requestId?: number }
	| { type: 'tracing'; action: 'dump'; dir: string; requestId: number };

export interface Work {
	id: number;
	flowId?: number;
	revision: number;
	operation: Operation;
	params: unknown;
	/** Replace the open set on membership changes, otherwise patch only these entries. */
	incremental: boolean;
	documents: DocumentSnapshot[];
	config: ProjectOptions;
	fileChanges?: FileEvent[];
	cancellation: SharedArrayBuffer;
}

export type WorkerEvent =
	| { type: 'ready'; backend?: 'typescript6' | 'typescript71'; nativeChildPid?: number }
	| { type: 'changed'; file?: string }
	| { type: 'inputs'; files: Map<string, string[]> }
	| { type: 'fallback'; reason: string }
	| { type: 'backendFailure'; reason: string }
	| { type: 'traceAck'; requestId: number; error?: string }
	| {
			type: 'result';
			id: number;
			revision: number;
			result: unknown;
			cancelled: boolean;
			error?: string;
	  }
	| { type: 'log'; message: string };
