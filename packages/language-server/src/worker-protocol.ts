import type { LitRenameLocation } from '@litlupe/analyzer';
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

export interface RenamePlan {
	locations: LitRenameLocation[];
	sources: Map<string, { text: string; version: number | null }>;
}

export interface Work {
	id: number;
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
	| { type: 'ready'; backend?: 'typescript6' | 'typescript71' }
	| { type: 'changed'; file?: string }
	| { type: 'inputs'; files: Map<string, string> }
	| { type: 'fallback'; reason: string }
	| { type: 'backendFailure'; reason: string }
	| {
			type: 'result';
			id: number;
			revision: number;
			result: unknown;
			cancelled: boolean;
			error?: string;
	  }
	| { type: 'log'; message: string };
