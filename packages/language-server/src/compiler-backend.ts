import type { LitLupeConfig, LitCompiler } from '@litlupe/analyzer';
import type { ProjectOptions } from '@litlupe/analyzer/config';
import type { FileEvent } from 'vscode-languageserver/node.js';

export type TypeScriptModule = typeof import('typescript');

export type CompilerBackendSetting = NonNullable<ProjectOptions['compilerBackend']>;

export interface CompilerBackend {
	readonly kind: 'typescript6' | 'typescript71';
	readonly compiler: LitCompiler;
	readonly inputs?: readonly string[];
	/** Apply an Overlay batch before leasing one immutable compiler Snapshot for a Work item. */
	withSnapshot<T>(
		overlays: ReadonlyMap<string, string | null>,
		run: () => T,
		changes?: readonly FileEvent[],
	): T;
	dispose(): void;
}

export function compilerBackendSetting(config: ProjectOptions): CompilerBackendSetting {
	return config.compilerBackend === 'typescript6' ? 'typescript6' : 'automatic';
}

/** Server policy must never enter LitLupe's makeConfig. */
export function analyzerConfig(config: ProjectOptions): Partial<LitLupeConfig> {
	const { compilerBackend: _compilerBackend, ...analyzer } = config;
	return analyzer;
}

export class CompilerBackendFailure extends Error {}

export class CompilerConfigRejected extends Error {}

export function errorMessage(error: unknown): string {
	return String(error instanceof Error ? error.message : error)
		.replace(/\s+/g, ' ')
		.trim();
}

/** Preserve the cause (including the rejected option) in a single notification sentence. */
export function fallbackReason(reason: string): string {
	return (
		errorMessage(reason)
			.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]
			.replace(/[.!?]+$/, '') + '.'
	);
}
