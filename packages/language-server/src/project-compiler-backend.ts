import type { LitCompiler } from '@litlupe/analyzer';
import type { FileEvent } from 'vscode-languageserver/node';

import type { CompilerBackend, CompilerBackendSetting } from './compiler-backend.js';

import { CompilerConfigRejected, errorMessage, fallbackReason } from './compiler-backend.js';
import { TypeScript6Backend } from './typescript6-backend.js';
import { TypeScript71Backend } from './typescript71-backend.js';

/** Exactly one Compiler backend performs analysis for each Project. */
export class ProjectCompilerBackend implements CompilerBackend {
	private backend: CompilerBackend;
	readonly compiler: LitCompiler = {
		withOperation: (callback) => this.backend.compiler.withOperation(callback),
	};

	constructor(
		private readonly configFile: string,
		setting: CompilerBackendSetting,
		private readonly onDiskChange: (file: string) => void,
		private readonly fallback: (reason: string) => void,
		/** The TypeScript 7.1 process exited or its pipe failed; the Project needs a new worker. */
		backendFailed: (reason: string) => void = () => {},
		/** @internal Dependency injection for startup-failure tests. */
		create71: (configFile: string, failed: (reason: string) => void) => CompilerBackend = (
			configFile,
			failed,
		) => new TypeScript71Backend(configFile, failed),
	) {
		if (setting === 'typescript6') {
			this.backend = this.createTypeScript6();
		} else {
			try {
				this.backend = create71(configFile, backendFailed);
			} catch (error) {
				fallback(
					fallbackReason(
						error instanceof CompilerConfigRejected
							? error.message
							: `TypeScript 7.1 failed to start: ${errorMessage(error)}`,
					),
				);
				this.backend = this.createTypeScript6();
			}
		}
	}

	get inputs(): readonly string[] {
		return this.backend.inputs ?? [];
	}

	get kind() {
		return this.backend.kind;
	}

	get childPid(): number | undefined {
		return this.backend.childPid;
	}

	private createTypeScript6(): TypeScript6Backend {
		return new TypeScript6Backend(this.configFile, this.onDiskChange);
	}

	withSnapshot<T>(
		overlays: ReadonlyMap<string, string | null>,
		run: () => T,
		changes: readonly FileEvent[] = [],
		onSnapshotReady?: () => void,
	): T {
		let entered = false;
		try {
			return this.backend.withSnapshot(
				overlays,
				() => {
					entered = true;
					return run();
				},
				changes,
				onSnapshotReady,
			);
		} catch (error) {
			if (entered || !(error instanceof CompilerConfigRejected)) {
				throw error;
			}
			this.backend.dispose();
			this.backend = this.createTypeScript6();
			this.fallback(fallbackReason(error.message));
			return this.backend.withSnapshot(overlays, run, [], onSnapshotReady);
		}
	}

	dispose(): void {
		this.backend.dispose();
	}
}
