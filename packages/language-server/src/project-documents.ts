import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ProjectScheduler } from './project-scheduler.js';
import type { DocumentSnapshot } from './worker-protocol.js';

import { fileIdentity, filePathFromUri, findProjectConfig } from './project-config.js';
import { ProjectWatch } from './project-watch.js';

interface OpenBuffer {
	snapshot: DocumentSnapshot;
	file: string;
	key: string;
	owner?: string;
}

export interface DocumentProject {
	session: ProjectScheduler;
	active?: string;
	inputs: ReturnType<typeof compilerInputs>;
}

export function isProjectConfig(file: string): boolean {
	return /^(?:ts|js)config\.json$/.test(path.basename(file));
}

export function compilerInputs(byIdentity = new Map<string, string[]>()) {
	const aliases = new Set<string>();
	for (const [key, files] of byIdentity) {
		for (const file of files) {
			if (file !== key) {
				aliases.add(file);
			}
		}
	}

	return {
		files: () => [...byIdentity.values()].flat(),
		// A watched symlink may no longer resolve to its previously published key.
		contains: (key: string, file: string, previousKey?: string) =>
			byIdentity.has(key) ||
			aliases.has(file) ||
			(previousKey != null && previousKey !== key && byIdentity.has(previousKey)),
		paths(project: string, buffer: OpenBuffer, ambiguous = false) {
			const files = byIdentity.get(buffer.key) ?? [];
			// If multiple editors name this file, only share exact path matches.
			if (ambiguous) {
				return buffer.owner !== project && files.includes(buffer.file) ? [buffer.file] : [];
			}
			// The owner already supplies the editor path. Other compiler paths need overlays.
			return buffer.owner === project ? files.filter((file) => file !== buffer.file) : files;
		},
	};
}

/** Route each editor document to one project and share its contents with all compiler inputs. */
export class ProjectDocuments {
	private readonly buffers = new Map<string, OpenBuffer>();
	private readonly routing: ProjectWatch;
	private clientWatches = false;

	constructor(
		private readonly projects: ReadonlyMap<string, DocumentProject>,
		private readonly session: (project: string) => ProjectScheduler,
		private readonly forget: (project: string) => void,
		private readonly clearDiagnostics: (snapshot: DocumentSnapshot) => void,
		warn: (message: string) => void,
	) {
		// A nearer config can appear outside the compiler graph, including for excluded files.
		this.routing = new ProjectWatch((uri, event) => {
			const file = filePathFromUri(event.uri);
			if (file && isProjectConfig(file)) {
				this.sessionFor(uri);
			} else if (file && this.buffers.get(uri)?.file === file) {
				this.refreshIdentity(file, fileIdentity(file));
			}
		}, warn);
	}

	owner(uri: string) {
		return this.buffers.get(uri)?.owner;
	}

	setClientWatches(enabled: boolean) {
		this.clientWatches = enabled;
		if (!enabled) {
			for (const buffer of this.buffers.values()) {
				this.findOwner(buffer, true);
			}
		}
	}

	refreshOwners() {
		for (const uri of this.buffers.keys()) {
			this.sessionFor(uri);
		}
	}

	// The editor path itself may be a symlink outside the compiler's input list.
	refreshIdentity(file: string, key: string) {
		for (const buffer of this.buffers.values()) {
			if (buffer.file === file && buffer.key !== key) {
				this.update(buffer.snapshot);
			}
		}
	}

	private findOwner(buffer: OpenBuffer, watch = false) {
		const candidates: string[] = [];
		const project = findProjectConfig(buffer.file, candidates);
		if (!this.clientWatches && (watch || project !== buffer.owner || !buffer.owner)) {
			this.routing.update(buffer.snapshot.uri, [...candidates, buffer.file]);
		}
		return project;
	}

	sessionFor(uri: string, changed = false): ProjectScheduler | undefined {
		const buffer = this.buffers.get(uri);
		if (!buffer) {
			return undefined;
		}
		const previous = buffer.owner;
		const project = this.findOwner(buffer);
		const session = project ? this.session(project) : undefined;
		buffer.owner = project;
		if (previous && previous !== project) {
			this.release(previous, uri);
		}
		if (project !== previous || changed) {
			session?.update(buffer.snapshot);
			if (!session || session.settings.disable) {
				this.clearDiagnostics(buffer.snapshot);
			}
		}
		return session;
	}

	private release(project: string, uri: string) {
		const state = this.projects.get(project);
		state?.session.close(uri);
		// A recreated config must start from its new settings even inside the idle grace period.
		if (state && !existsSync(project) && !this.buffers.values().some((b) => b.owner === project)) {
			void state.session.dispose();
			this.forget(project);
		}
	}

	update(snapshot: DocumentSnapshot) {
		const file = filePathFromUri(snapshot.uri);
		if (!file) {
			return;
		}
		const previous = this.buffers.get(snapshot.uri);
		const buffer = {
			file,
			key: fileIdentity(file),
			owner: previous?.owner,
			snapshot,
		};
		this.buffers.set(snapshot.uri, buffer);
		this.sessionFor(snapshot.uri, true);
		this.notifyConsumers(buffer, !previous, previous?.key);
	}

	close(uri: string) {
		const buffer = this.buffers.get(uri);
		this.buffers.delete(uri);
		this.routing.update(uri, []);
		if (buffer?.owner) {
			this.release(buffer.owner, uri);
		}
		if (buffer) {
			this.notifyConsumers(buffer);
		}
	}

	private notifyConsumers(
		{ file, key, owner, snapshot }: OpenBuffer,
		opened = false,
		previousKey?: string,
	) {
		for (const [project, state] of this.projects) {
			if (project === owner) {
				continue;
			}
			if (state.inputs.contains(key, file, previousKey)) {
				state.session.importChanged();
			} else if (
				opened &&
				!this.clientWatches &&
				state.active !== 'typescript6' &&
				file.startsWith(path.dirname(project) + path.sep)
			) {
				// A newly created nested file may satisfy a previously unresolved import.
				state.session.changedFiles([{ uri: snapshot.uri, type: 1 }]);
			}
		}
	}

	replaceInputs(project: string, state: DocumentProject, files: Map<string, string[]>) {
		const previous = state.inputs;
		state.inputs = compilerInputs(files);
		for (const buffer of this.buffers.values()) {
			const before = previous.paths(project, buffer);
			const after = state.inputs.paths(project, buffer);
			// Replay on discovery and when a retargeted symlink loses its old open buffer.
			if (before.length !== after.length || before.some((file, i) => file !== after[i])) {
				state.session.discoveredImport();
				break;
			}
		}
	}

	imports(project: string): DocumentSnapshot[] {
		const inputs = this.projects.get(project)?.inputs;
		const result: DocumentSnapshot[] = [];
		for (const peers of Map.groupBy(this.buffers.values(), (buffer) => buffer.key).values()) {
			for (const buffer of peers) {
				const { file, snapshot } = buffer;
				for (const input of inputs?.paths(project, buffer, peers.length > 1) ?? []) {
					result.push(
						input === file ? snapshot : { ...snapshot, inputUri: pathToFileURL(input).href },
					);
				}
			}
		}
		return result;
	}

	dispose() {
		this.routing.close();
		this.buffers.clear();
	}
}
