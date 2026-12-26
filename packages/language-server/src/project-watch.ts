import type { FileEvent } from 'vscode-languageserver/node';

import { existsSync, watch, watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

interface DirectoryWatch {
	close(): void;
	update?(files: Set<string>): void;
}

interface DirectoryEntry {
	watcher: DirectoryWatch;
	files: Set<string>;
	projects: Set<string>;
}

// Watch only directories containing actual program inputs. Share a single OS handle
// across projects, including referenced declarations outside the client's workspace.
export class ProjectWatch {
	private readonly directories = new Map<string, DirectoryEntry>();
	private readonly inputs = new Map<string, Set<string>>();

	constructor(
		private readonly notify: (project: string, event: FileEvent) => void,
		private readonly warn: (message: string) => void,
		private readonly onPollFallback?: (dir: string) => void,
	) {}

	update(project: string, files: readonly string[], clientRoot?: string) {
		const inputs = new Set(
			files.filter((file) => {
				if (!clientRoot) {
					return true;
				}
				const relative = path.relative(clientRoot, file);
				return relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
			}),
		);
		if (inputs.size) {
			this.inputs.set(project, inputs);
		} else {
			this.inputs.delete(project);
		}
		const wanted = new Map<string, { files: Set<string>; projects: Set<string> }>();
		for (const [owner, sources] of this.inputs) {
			for (const file of sources) {
				const dir = path.dirname(file);
				let entry = wanted.get(dir);
				if (!entry) {
					wanted.set(dir, (entry = { files: new Set(), projects: new Set() }));
				}
				entry.files.add(file);
				entry.projects.add(owner);
			}
		}
		for (const [dir, entry] of this.directories) {
			if (!wanted.has(dir)) {
				entry.watcher.close();
				this.directories.delete(dir);
			}
		}
		for (const [dir, { files: sources, projects }] of wanted) {
			const entry = this.directories.get(dir);
			if (entry) {
				entry.files = sources;
				entry.projects = projects;
				entry.watcher.update?.(sources);
			} else {
				const created: DirectoryEntry = {
					watcher: this.start(dir, () => created),
					files: sources,
					projects,
				};
				this.directories.set(dir, created);
				created.watcher.update?.(sources);
			}
		}
	}

	private start(dir: string, getEntry: () => DirectoryEntry): DirectoryWatch {
		const isNodeModules = dir.split(path.sep).includes('node_modules');
		const changed = (name: string | null) => {
			if (!name || name === '.litluperc.json') {
				return;
			}
			const file = path.join(dir, name);
			const isScript = /\.[cm]?[jt]sx?$/.test(name);
			for (const key of getEntry().projects) {
				const known = this.inputs.get(key)?.has(file) ?? false;
				if (!known && (!isScript || isNodeModules)) {
					continue;
				}
				this.notify(key, {
					uri: pathToFileURL(file).href,
					type: !existsSync(file) ? 3 : known ? 2 : 1,
				});
			}
		};
		const fallback = (error: unknown) => {
			this.warn('Polling ' + dir + ': ' + String(error));
			this.onPollFallback?.(dir);
			return pollFiles((file) => changed(path.basename(file)));
		};
		try {
			const watcher = watch(dir, { persistent: false }, (_, name) => changed(name));
			watcher.on('error', (error) => {
				const entry = this.directories.get(dir);
				if (entry?.watcher !== watcher) {
					return;
				}
				watcher.close();
				const polling = fallback(error);
				entry.watcher = polling;
				polling.update(entry.files);
			});
			return watcher;
		} catch (error) {
			return fallback(error);
		}
	}

	close() {
		for (const entry of this.directories.values()) {
			entry.watcher.close();
		}
		this.directories.clear();
		this.inputs.clear();
	}
}

export function pollFiles(changed: (file: string) => void) {
	const listeners = new Map<string, () => void>();

	function update(files: Set<string>) {
		for (const [file, listener] of listeners) {
			if (files.has(file)) {
				continue;
			}
			unwatchFile(file, listener);
			listeners.delete(file);
		}
		for (const file of files) {
			if (listeners.has(file)) {
				continue;
			}
			const refresh = () => changed(file);
			watchFile(file, { interval: 500, persistent: false }, refresh);
			listeners.set(file, refresh);
		}
	}

	return { update, close: () => update(new Set()) };
}
