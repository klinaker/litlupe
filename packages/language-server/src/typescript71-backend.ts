import type * as FileSystem from 'typescript-7.1/fs' with { 'resolution-mode': 'import' };
import type * as Sync from 'typescript-7.1/sync' with { 'resolution-mode': 'import' };
import type { FileEvent } from 'vscode-languageserver/node';

import { TypeScript71Project } from '@litlupe/analyzer/typescript71';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { CompilerBackend } from './compiler-backend.js';

import { filePathFromUri } from './project-config.js';

export { typescript71Executable } from '@litlupe/analyzer/typescript71';

const require = createRequire(import.meta.url);

export class TypeScript71Backend extends TypeScript71Project implements CompilerBackend {
	private readonly overlays = new Map<string, string>();
	// Layers persist across snapshots, so restore disk contents when an overlay closes.
	private readonly layeredFiles = new Set<string>();
	private synchronized = false;

	withSnapshot<T>(
		overlays: ReadonlyMap<string, string | null>,
		run: () => T,
		changes: readonly FileEvent[] = [],
		onSnapshotReady?: () => void,
	): T {
		return this.withUpdatedSnapshot(
			() => {
				onSnapshotReady?.();
				return run();
			},
			() => {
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
				if (this.synchronized && !hasChanges) {
					return undefined;
				}
				this.synchronized = true;
				return {
					fileSystem: createFileSystemLayer(files, { removedPaths }),
					fileNotifications: notifications,
					ensurePrograms: true,
				};
			},
		);
	}
}
