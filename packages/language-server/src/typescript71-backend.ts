import type { LitCompiler } from '@litlupe/analyzer';
import type { ChildProcess } from 'node:child_process';
import type * as FileSystem from 'typescript-7.1/fs' with { 'resolution-mode': 'import' };
import type * as Sync from 'typescript-7.1/sync' with { 'resolution-mode': 'import' };
import type { FileEvent } from 'vscode-languageserver/node.js';

import { TypeScript71Compiler } from '@litlupe/analyzer/typescript71';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { CompilerBackend } from './compiler-backend.js';

import {
	CompilerBackendFailure,
	CompilerConfigRejected,
	errorMessage,
} from './compiler-backend.js';
import { filePathFromUri } from './project-config.js';

const require = createRequire(import.meta.url);

/** Resolve through Bundled TypeScript 7.1, never the Project TypeScript. */
export function typescript71Executable(): string {
	const bundledRequire = createRequire(import.meta.resolve('typescript-7.1/package.json'));
	const platformPackage = bundledRequire.resolve(
		`@typescript/typescript-${process.platform}-${process.arch}/package.json`,
	);
	return path.join(path.dirname(platformPackage), 'lib', 'tsc');
}

export class TypeScript71Backend implements CompilerBackend {
	readonly kind = 'typescript71';
	readonly compiler: LitCompiler;
	private readonly api: Sync.API;
	private snapshot: Sync.Snapshot;
	private readonly overlays = new Map<string, string>();
	// Layers persist across Snapshots; these paths need explicit disk restoration after an Overlay closes.
	private readonly layeredFiles = new Set<string>();
	private active = 0;
	private disposed = false;
	private closed = false;
	private synchronized = false;
	private readonly channel?: NativeChannel;
	/** Set once the API process is gone or its pipe failed; no request may reach the channel afterwards. */
	private failure?: string;
	inputs: string[] = [];

	constructor(
		private readonly configFile: string,
		/** Called once, possibly while idle, when the API process exits or its pipe fails. */
		private readonly onFailure: (reason: string) => void = () => {},
		/** @internal Dependency injection for lifecycle and startup-failure tests. */
		createAPI: (options: Sync.APIOptions) => Sync.API = (options) => {
			const { API } = require('typescript-7.1/sync') as typeof Sync;
			return new API(options);
		},
	) {
		const executable = typescript71Executable();

		this.api = createAPI({ tsserverPath: executable, cwd: path.dirname(configFile) });
		this.channel = nativeChannel(this.api);
		// Node closes the pipes in the same tick that emits 'exit', and the next spawned process reuses those descriptor
		// numbers. Close the channel before any later request can write to (or block reading from) another process.
		this.channel?.child.once('exit', (code, signal) => {
			if (!this.closed) {
				this.fail(
					`TypeScript 7.1 process exited (${signal ? `signal ${signal}` : `code ${code}`})`,
				);
			}
		});
		try {
			const parsed = this.api.parseConfigFile(configFile);
			this.rejectConfig(parsed.errors);
			this.snapshot = this.api.createSnapshot({ openProjects: [configFile], ensurePrograms: true });
			this.checkConfig();
		} catch (error) {
			this.closed = true;
			try {
				this.api.close();
			} finally {
				this.reap();
			}
			throw error;
		}
		const compiler = new TypeScript71Compiler(this.api, () => this.snapshot, configFile);
		this.compiler = {
			withOperation: (callback) => {
				this.ensureLive();
				this.active++;
				try {
					return compiler.withOperation(callback);
				} catch (error) {
					throw this.compilerFailure(error);
				} finally {
					this.active--;
					if (this.disposed && this.active === 0) {
						this.close();
					}
				}
			},
		};
	}

	withSnapshot<T>(
		overlays: ReadonlyMap<string, string | null>,
		run: () => T,
		changes: readonly FileEvent[] = [],
	): T {
		this.ensureLive();
		if (this.active > 0) {
			throw new Error('Cannot replace a compiler Snapshot during an operation');
		}
		const { createFileSystemLayer } = require('typescript-7.1/fs') as typeof FileSystem;
		const notifications: Sync.FileNotifications = { created: [], changed: [], deleted: [] };
		const refresh = new Set<string>();
		for (const change of changes) {
			const file = filePathFromUri(change.uri);
			if (file == null) {
				continue;
			}
			(change.type === 1
				? notifications.created
				: change.type === 2
					? notifications.changed
					: notifications.deleted)!.push(file);
			if (this.layeredFiles.has(file)) {
				refresh.add(file);
			}
		}
		for (const [file, text] of overlays) {
			if (text === this.overlays.get(file) || (text == null && !this.overlays.has(file))) {
				continue;
			}
			if (text == null) {
				this.overlays.delete(file);
			} else {
				this.overlays.set(file, text);
			}
			this.layeredFiles.add(file);
			refresh.add(file);
			notifications.changed!.push(file);
		}
		const files: Array<[string, string]> = [];
		const removedPaths: string[] = [];
		for (const file of refresh) {
			const overlay = this.overlays.get(file);
			if (overlay != null) {
				files.push([file, overlay]);
			} else {
				try {
					files.push([file, readFileSync(file, 'utf8')]);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
						throw error;
					}
					removedPaths.push(file);
				}
			}
		}
		const hasChanges =
			notifications.created!.length +
				notifications.changed!.length +
				notifications.deleted!.length >
			0;
		if (!this.synchronized || hasChanges) {
			try {
				const previous = this.snapshot;
				this.snapshot = previous.update({
					fileSystem: createFileSystemLayer(files, { removedPaths }),
					fileNotifications: notifications,
					ensurePrograms: true,
				});
				previous.dispose();
				this.checkConfig();
				this.synchronized = true;
			} catch (error) {
				if (error instanceof CompilerConfigRejected) {
					throw error;
				}
				throw this.compilerFailure(error);
			}
		}
		this.active++;
		try {
			return run();
		} finally {
			this.active--;
			if (this.disposed && this.active === 0) {
				this.close();
			}
		}
	}

	private checkConfig(): void {
		const project = this.snapshot.getConfiguredProject(this.configFile);
		if (!project) {
			throw new Error(`TypeScript 7.1 did not load ${this.configFile}`);
		}
		this.inputs = [
			...project.program.getConfigFileNames(),
			...project.program.getSourceFileNames(),
		].filter((file) => !/\/typescript-[^/]+\/lib\/lib.*\.d\.ts$/.test(file));
		this.rejectConfig([
			...project.program.getConfigFileParsingDiagnostics(),
			...project.program.getProgramDiagnostics(),
		]);
	}

	private rejectConfig(diagnostics: readonly Sync.Diagnostic[]): void {
		const error = diagnostics.find((diagnostic) => diagnostic.category === 1);
		if (error) {
			throw new CompilerConfigRejected(
				`TypeScript 7.1 rejected the Project config: ${errorMessage(error.text)}`,
			);
		}
	}

	dispose(): void {
		this.disposed = true;
		if (this.active === 0) {
			this.close();
		}
	}

	private ensureLive(): void {
		if (this.disposed) {
			throw new Error('Compiler backend is disposed');
		}
		if (this.failure != null) {
			throw new CompilerBackendFailure(this.failure);
		}
	}

	/** Attribute only failures at the pinned API transport boundary to the compiler process. */
	private compilerFailure(error: unknown): unknown {
		if (error instanceof CompilerBackendFailure) {
			return error;
		}
		return error instanceof Error && error.stack?.includes('/api/syncChannel.js')
			? this.fail(errorMessage(error))
			: error;
	}

	private fail(reason: string): CompilerBackendFailure {
		if (this.failure == null) {
			this.failure = reason;
			this.channel?.close();
			this.onFailure(reason);
		}
		return new CompilerBackendFailure(reason);
	}

	private close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		try {
			// A failed channel is closed already; releasing its Snapshot would need the process that is gone.
			if (this.failure != null) {
				return;
			}
			try {
				this.snapshot.dispose();
			} finally {
				this.api.close();
			}
		} finally {
			this.reap();
		}
	}

	/**
	 * The channel unrefs its process and only signals it on close. Keep this thread's event loop alive until it has
	 * reaped the process: a Project worker thread that exits first leaves a `<defunct>` process behind.
	 */
	private reap(): void {
		const child = this.channel?.child;
		if (child == null || child.exitCode != null || child.signalCode != null) {
			return;
		}
		child.ref();
		const timeout = setTimeout(() => child.kill('SIGKILL'), 2_000);
		timeout.unref();
		child.once('exit', () => clearTimeout(timeout));
	}
}

interface NativeChannel {
	readonly child: ChildProcess;
	close(): void;
}

/** The spawned API process behind the pinned TypeScript 7.1 sync client, if this API instance has one. */
function nativeChannel(api: Sync.API): NativeChannel | undefined {
	const channel = (api as unknown as { client?: { channel?: Partial<NativeChannel> } }).client
		?.channel;
	return typeof channel?.close === 'function' && typeof channel.child?.once === 'function'
		? (channel as NativeChannel)
		: undefined;
}
