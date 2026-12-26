import type {
	FileWatcherCallback,
	FileWatcherEventKind,
	Program,
	SemanticDiagnosticsBuilderProgram,
	System,
	WatchCompilerHostOfConfigFile,
	WatchOfConfigFile,
} from 'typescript';
import type { FileEvent } from 'vscode-languageserver/node';

import { TypeScript6Compiler } from '@litlupe/analyzer';
import { createRequire } from 'node:module';
import path from 'node:path';
import bundledTypeScript from 'typescript';

import type { CompilerBackend, TypeScriptModule } from './compiler-backend.js';

import { filePathFromUri } from './project-config.js';

/**
 * TypeScript 6 backend.
 *
 * Uses Project TypeScript below major 7, otherwise Bundled TypeScript 6.
 * Maintains the Project with a watch program and in-memory Overlays.
 */
export class TypeScript6Backend implements CompilerBackend {
	readonly kind = 'typescript6';
	inputs: string[] = [];
	readonly compiler: TypeScript6Compiler;
	readonly ts: TypeScriptModule;
	private readonly configFile: string;
	private readonly overlays = new Map<string, string>();
	private readonly listeners = new Map<string, Set<WatchListener>>();
	private readonly immediateTimers = new Map<number, () => void>();
	private nextTimer = 1;
	private snapshot: Program | undefined;
	private readonly onDiskChange?: (file: string) => void;
	private readonly watch: WatchOfConfigFile<SemanticDiagnosticsBuilderProgram>;

	constructor(
		configFile: string,
		onDiskChange?: (file: string) => void,
		typescriptModule?: TypeScriptModule,
	) {
		this.configFile = path.resolve(configFile);
		this.onDiskChange = onDiskChange;
		this.ts =
			typescriptModule ?? selectTypeScript(path.dirname(this.configFile), bundledTypeScript);
		this.watch = this.ts.createWatchProgram(this.createWatchHost());
		this.compiler = new TypeScript6Compiler(this.ts, () => this.getProgram());
	}

	getProgram(): Program {
		return this.snapshot ?? this.watch.getProgram().getProgram();
	}

	/** Apply the latest Overlay batch and use one program/checker for the entire operation. */
	withSnapshot<T>(
		overlays: ReadonlyMap<string, string | null>,
		run: () => T,
		changes: readonly FileEvent[] = [],
		onSnapshotReady?: () => void,
	): T {
		// The server may observe an inherited config before the compiler's own
		// polling watcher. Apply it before binding this request's program.
		const { Created, Changed, Deleted } = this.ts.FileWatcherEventKind;
		const kinds = { 1: Created, 2: Changed, 3: Deleted };
		for (const { uri, type } of changes) {
			const file = filePathFromUri(uri);
			if (file && /\.jsonc?$/i.test(file)) {
				this.fire(this.normalize(file), kinds[type]);
			}
		}
		for (const [file, text] of overlays) {
			const key = this.normalize(file);
			if (text == null) {
				if (this.overlays.delete(key)) {
					this.fire(key, this.ts.FileWatcherEventKind.Changed);
				}
			} else if (this.overlays.get(key) !== text) {
				this.overlays.set(key, text);
				this.fire(key, this.ts.FileWatcherEventKind.Changed);
			}
		}
		// Flush the batched watch notifications before binding the operation snapshot.
		this.flushProgramUpdates();
		this.snapshot = this.watch.getProgram().getProgram();
		onSnapshotReady?.();
		try {
			return run();
		} finally {
			this.snapshot = undefined;
		}
	}

	dispose(): void {
		this.watch.close();
		this.listeners.clear();
		this.overlays.clear();
	}

	private createWatchHost(): WatchCompilerHostOfConfigFile<SemanticDiagnosticsBuilderProgram> {
		const ts = this.ts;
		const system: System = {
			...ts.sys,
			readFile: (fileName, encoding) => {
				const overlayText = this.overlays.get(this.normalize(fileName));
				if (overlayText != null) {
					return overlayText;
				}
				return ts.sys.readFile(fileName, encoding);
			},
			fileExists: (fileName) => {
				if (this.overlays.has(this.normalize(fileName))) {
					return true;
				}
				return ts.sys.fileExists(fileName);
			},
			watchFile: (fileName, callback, pollingInterval, options) => {
				const key = this.normalize(fileName);
				const entry = { fileName, callback };
				const listeners = this.listeners.get(key) ?? new Set<WatchListener>();
				this.listeners.set(key, listeners);
				listeners.add(entry);
				let contents = ts.sys.readFile(fileName);
				let present = ts.sys.fileExists(fileName);
				const inner = ts.sys.watchFile?.(
					fileName,
					(...args) => {
						callback(...args);
						const exists = ts.sys.fileExists(fileName);
						// fs.watchFile initially calls back with zero stats for missing files.
						// TypeScript still receives it, but absent → absent is no disk change.
						const nextContents = ts.sys.readFile(fileName);
						if (present !== exists || contents !== nextContents) {
							this.onDiskChange?.(fileName);
						}
						present = exists;
						contents = nextContents;
					},
					pollingInterval,
					options,
				);
				return {
					close: () => {
						listeners.delete(entry);
						inner?.close();
					},
				};
			},
			watchDirectory: (directory, callback, recursive, options) =>
				ts.sys.watchDirectory!(
					directory,
					(file) => {
						// Polling can report the directory itself immediately after the config was
						// created. Invalidate only if TypeScript rebuilt the program.
						const before = this.inputs;
						callback(file);
						this.flushProgramUpdates();
						if (this.inputs !== before) {
							this.onDiskChange?.(file);
						}
					},
					recursive,
					options,
				),
			setTimeout: (callback, ms, ...args) => {
				const operation = args[0];
				if (
					operation === 'timerToUpdateProgram' ||
					operation === 'timerToInvalidateFailedLookupResolutions'
				) {
					const id = -this.nextTimer++;
					this.immediateTimers.set(id, () => callback(...args));
					return id;
				}
				const schedule = ts.sys.setTimeout ?? setTimeout;
				const timer = schedule(callback, ms, ...args);
				if (timer != null && typeof timer === 'object' && 'unref' in timer) {
					timer.unref();
				}
				return timer;
			},
			clearTimeout: (id) => {
				if (typeof id === 'number' && this.immediateTimers.delete(id)) {
					return;
				}
				const cancel = ts.sys.clearTimeout ?? clearTimeout;
				cancel(id);
			},
		};

		const host = ts.createWatchCompilerHost(
			this.configFile,
			{ noEmit: true },
			system,
			ts.createSemanticDiagnosticsBuilderProgram,
			() => {},
			() => {},
		);
		// The default callback checks the entire project and emits build output on each update.
		// This host only maintains the Program; TypeScript diagnostics belong to the IDE.
		host.afterProgramCreate = (builder) => {
			const program = builder.getProgram();
			this.inputs = program
				.getSourceFiles()
				.filter((file) => !program.isSourceFileDefaultLibrary(file))
				.map((file) => file.fileName);
		};
		return host;
	}

	private flushProgramUpdates(): void {
		for (let guard = 0; this.immediateTimers.size > 0 && guard < 20; guard++) {
			const runs = [...this.immediateTimers.values()];
			this.immediateTimers.clear();
			for (const run of runs) {
				run();
			}
		}
	}

	private fire(key: string, eventKind: FileWatcherEventKind): void {
		const listeners = this.listeners.get(key);
		if (listeners == null) {
			return;
		}
		for (const listener of listeners) {
			listener.callback(listener.fileName, eventKind);
		}
	}

	private normalize(fileName: string): string {
		const resolved = this.ts.sys.resolvePath(fileName);
		return this.ts.sys.useCaseSensitiveFileNames ? resolved : resolved.toLowerCase();
	}
}

interface WatchListener {
	fileName: string;
	callback: FileWatcherCallback;
}

/**
 * Load Project TypeScript below major 7, otherwise Bundled TypeScript 6.
 */
export function selectTypeScript(
	projectDirectory: string,
	bundledTypeScriptModule: TypeScriptModule = bundledTypeScript,
): TypeScriptModule {
	const projectTypeScript = readProjectTypeScript(projectDirectory);
	if (projectTypeScript == null) {
		return bundledTypeScriptModule;
	}
	const major = majorVersion(projectTypeScript.version);
	if (major < 7) {
		return projectTypeScript;
	}
	return bundledTypeScriptModule;
}

function readProjectTypeScript(projectDirectory: string): TypeScriptModule | undefined {
	try {
		const require = createRequire(path.join(projectDirectory, 'package.json'));
		const loaded: unknown = require('typescript');
		if (
			loaded == null ||
			typeof loaded !== 'object' ||
			!('version' in loaded) ||
			typeof loaded.version !== 'string'
		) {
			return undefined;
		}
		return loaded as TypeScriptModule;
	} catch {
		return undefined;
	}
}

function majorVersion(version: string): number {
	const major = Number.parseInt(version.split('.')[0] ?? '', 10);
	return Number.isFinite(major) ? major : 0;
}
