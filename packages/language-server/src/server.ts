import type {
	Connection,
	CancellationToken,
	FileEvent,
	CompletionItem,
	CompletionList,
	Hover,
	Location,
	CodeAction,
	Diagnostic,
} from 'vscode-languageserver/node';

import {
	readConfig,
	readTsConfig,
	makeConfig,
	mergeConfig,
	configPaths,
	type ProjectOptions,
} from '@litlupe/analyzer/config';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
	TextDocuments,
	TextDocumentSyncKind,
	ResponseError,
	DidChangeWatchedFilesNotification,
} from 'vscode-languageserver/node';

import type { TransportFactory } from './project-scheduler.js';
import type { DocumentSnapshot, Operation, RenamePlan, WorkerEvent } from './worker-protocol.js';

import manifest from '../package.json' with { type: 'json' };
import {
	filePathFromUri,
	fileIdentity,
	findProjectConfig,
	CONFIGURATION_SECTION,
	readPartial,
	resolveWorkspaceRoot,
	withWorkspaceCwd,
} from './project-config.js';
import { ProjectScheduler, AnalysisCancelled } from './project-scheduler.js';
import { pollFiles, ProjectWatch } from './project-watch.js';
import { renameWorkspaceEdit } from './translate.js';

export { findProjectConfig } from './project-config.js';

export const WATCHED_FILES_GLOB = '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json}';

interface OpenBuffer {
	snapshot: DocumentSnapshot;
	file: string;
	key: string;
	owner?: string;
}

interface ProjectState {
	session: ProjectScheduler;
	active?: string;
	shared?: ProjectOptions;
	configFiles: Map<string, string | undefined>;
	configWatch: ReturnType<typeof pollFiles>;
	inputs: Map<string, string>;
	aliases: Set<string>;
}

export function startLitLanguageServer(
	connection: Connection,
	createTransport?: (configFile: string) => TransportFactory,
): void {
	const documents = new TextDocuments(TextDocument);
	const projects = new Map<string, ProjectState>();
	const buffers = new Map<string, OpenBuffer>();
	const fallbackProjects = new Set<string>();
	const closingWorkers = new Set<Promise<void>>();
	let config: ProjectOptions = {};
	let workspaceRoot: string | undefined;
	let configurationSupported = false;
	let documentChanges = false;
	let versionedRename = false;
	let dynamicWatchedFiles = false;
	let shuttingDown = false;
	let metadata = false;
	// A nearer config can appear outside the compiler graph, including for excluded files.
	const routing = new ProjectWatch(
		(uri, event) => {
			const file = filePathFromUri(event.uri);
			if (file && isProjectConfig(file)) {
				sessionFor(uri);
			}
		},
		(message) => connection.console.warn(message),
	);
	const watchers = new ProjectWatch(
		(project, event) => projects.get(project)?.session.changedFiles([event]),
		(message) => connection.console.warn(message),
	);

	function publish(project: string) {
		if (!metadata || shuttingDown) {
			return;
		}
		const state = projects.get(project);
		const settings = state?.session.settings;
		if (!state || !settings) {
			return;
		}
		const directory = path.dirname(project);
		const file = configPaths(directory, workspaceRoot).find((candidate) => existsSync(candidate));
		const effective = makeConfig(settings);
		// JSON encodes Infinity as null. Use the same unlimited value as the config file.
		if (!Number.isFinite(effective.maxProjectImportDepth)) {
			effective.maxProjectImportDepth = -1;
		}
		if (!Number.isFinite(effective.maxNodeModuleImportDepth)) {
			effective.maxNodeModuleImportDepth = -1;
		}
		void connection.sendNotification('litlupe/project', {
			version: 1,
			project,
			file,
			backend: state.active,
			settings: { ...effective, compilerBackend: settings.compilerBackend ?? 'automatic' },
			defaults: makeConfig({ strict: settings.strict }).rules,
		});
	}

	function configure(project: string) {
		const state = projects.get(project);
		if (!state) {
			return;
		}
		const directory = path.dirname(project);
		try {
			state.shared = readConfig(directory, workspaceRoot);
		} catch (error) {
			connection.console.error(logErrorMessage(error));
		}
		const previous = state.configFiles;
		const { plugin, files } = readTsConfig(project);
		state.configFiles = files;
		const settings = withWorkspaceCwd(mergeConfig(plugin, state.shared, config), workspaceRoot);
		const wasDisabled = state.session.settings.disable;
		state.session.configure(settings);
		if (settings.disable && !wasDisabled) {
			for (const document of documents.all()) {
				if (buffers.get(document.uri)?.owner === project) {
					connection.sendDiagnostics({
						uri: document.uri,
						version: document.version,
						diagnostics: [],
					});
				}
			}
		}
		publish(project);
		watchSettings(project, state);
		// A client batch, the compiler and polling may observe the same change.
		// Forward it on the first read, even when another settings file triggered it.
		state.session.changedFiles(configChanges(previous, files));
	}

	function watchSettings(project: string, state: ProjectState) {
		// Config files can be outside the client glob, or disable a project
		// before it has a worker. Poll only the resolved paths and candidates.
		const files = new Set(state.configFiles.keys());
		if (!dynamicWatchedFiles) {
			for (const file of configPaths(path.dirname(project), workspaceRoot)) {
				files.add(file);
			}
		}
		state.configWatch.update(files);
	}

	function watchInputs(project: string, state: ProjectState) {
		const files =
			state.active === 'typescript71'
				? [...state.inputs.values()].filter((file) => !state.configFiles.has(file))
				: [];
		watchers.update(project, files, dynamicWatchedFiles ? workspaceRoot : undefined);
	}

	function forget(project: string) {
		const state = projects.get(project);
		if (!state) {
			return;
		}
		projects.delete(project);
		state.configWatch.close();
		watchers.update(project, []);
	}

	function importedDocuments(project: string): DocumentSnapshot[] {
		const inputs = projects.get(project)?.inputs;
		const result: DocumentSnapshot[] = [];
		for (const { snapshot, file, key, owner } of buffers.values()) {
			const input = inputs?.get(key);
			if (input && owner !== project) {
				// Compilers can name the same workspace file through a symlink.
				result.push(
					input === file ? snapshot : { ...snapshot, inputUri: pathToFileURL(input).href },
				);
			}
		}
		return result;
	}

	function createWorkerTransport(project: string): TransportFactory {
		return (receive, failed, compilerBackend) => {
			const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), {
				workerData: { configFile: project, compilerBackend },
				stdout: true,
				stderr: true,
			});
			let disposed = false;
			const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()));
			worker.on('message', (event: WorkerEvent) => {
				if (disposed) {
					return;
				}
				const state = projects.get(project);
				if (event.type === 'changed' && event.file && state?.configFiles.has(event.file)) {
					configure(project);
					return;
				}
				if (event.type === 'inputs') {
					if (state) {
						const previous = state.inputs;
						state.inputs = event.files;
						// A watched symlink may no longer resolve to its previously published key.
						state.aliases = new Set(
							event.files
								.entries()
								.filter(([key, file]) => key !== file)
								.map(([, file]) => file),
						);
						for (const { key, owner } of buffers.values()) {
							// Also replay when a retargeted symlink loses its old open buffer.
							if (owner !== project && previous.get(key) !== state.inputs.get(key)) {
								state.session.discoveredImport();
								break;
							}
						}
					}
					if (state?.active === 'typescript71') {
						watchInputs(project, state);
					}
					return;
				}
				if ((event.type === 'ready' || event.type === 'fallback') && state) {
					state.active =
						event.type === 'ready' ? (event.backend ?? compilerBackend) : 'typescript6';
					watchInputs(project, state);
					publish(project);
				}
				receive(event);
			});
			worker.on('error', (error) => {
				if (!disposed) {
					failed(error instanceof Error ? error : new Error(String(error)));
				}
			});
			worker.on('exit', (code) => {
				if (!disposed) {
					failed(new Error(`Lit worker exited (${code})`));
				}
			});
			worker.stdout.on('data', (data) => connection.console.log(String(data)));
			worker.stderr.on('data', (data) => connection.console.error(String(data)));
			return {
				post: (work) => worker.postMessage(work),
				dispose: () => {
					disposed = true;
					const state = projects.get(project);
					if (state) {
						state.inputs.clear();
						state.aliases.clear();
						state.active = undefined;
						if (!shuttingDown) {
							watchInputs(project, state);
						}
					}
					// Let the Project worker close its API process before terminating the worker thread.
					worker.postMessage({ type: 'dispose' });
					const timeout = setTimeout(() => void worker.terminate(), 5_000);
					const closing = exited.finally(() => {
						clearTimeout(timeout);
						closingWorkers.delete(closing);
					});
					closingWorkers.add(closing);
					return closing;
				},
			};
		};
	}

	function findOwner(uri: string, file: string, previous?: string) {
		const candidates: string[] = [];
		const project = findProjectConfig(file, candidates);
		if (!dynamicWatchedFiles && (project !== previous || !previous)) {
			routing.update(uri, candidates);
		}
		return project;
	}

	function sessionFor(uri: string, changed = false): ProjectScheduler | undefined {
		const buffer = buffers.get(uri);
		if (!buffer || shuttingDown) {
			return undefined;
		}
		const project = findOwner(uri, buffer.file, buffer.owner);
		const previous = buffer.owner;
		const session = project ? projectSession(project) : undefined;
		buffer.owner = project;
		if (previous && previous !== project) {
			releaseDocument(previous, uri);
		}
		if (project !== previous || changed) {
			session?.update(buffer.snapshot);
			if (!session || session.settings.disable) {
				connection.sendDiagnostics({ uri, version: buffer.snapshot.version, diagnostics: [] });
			}
		}
		return session;
	}

	function releaseDocument(project: string, uri: string) {
		const state = projects.get(project);
		state?.session.close(uri);
		// A recreated config must start from its new settings even inside the idle grace period.
		if (
			state &&
			!existsSync(project) &&
			!Array.from(buffers.values()).some((buffer) => buffer.owner === project)
		) {
			void state.session.dispose();
			forget(project);
		}
	}

	function projectSession(project: string): ProjectScheduler {
		let state = projects.get(project);
		if (!state) {
			const session = new ProjectScheduler(
				createTransport?.(project) ?? createWorkerTransport(project),
				{
					imports: () => importedDocuments(project),
					diagnostics: (document, result) => {
						if (!shuttingDown && buffers.get(document.uri)?.owner === project) {
							connection.sendDiagnostics({
								uri: document.uri,
								version: document.version,
								diagnostics: result as Diagnostic[],
							});
						}
					},
					log: (message) => connection.console.log(message),
					error: (error) => connection.console.error(logErrorMessage(error)),
					idle: () => forget(project),
					fallback: (reason) => {
						if (fallbackProjects.has(project)) {
							return;
						}
						fallbackProjects.add(project);
						void connection.sendNotification('litlupe/compilerBackendFallback', {
							configFile: project,
							reason,
						});
					},
					paused: (reason) => {
						connection.window.showWarningMessage(reason);
					},
				},
			);
			const configWatch = pollFiles(() => configure(project));
			state = {
				session,
				inputs: new Map(),
				aliases: new Set(),
				configFiles: new Map(),
				configWatch,
			};
			projects.set(project, state);
			configure(project);
		}
		return state.session;
	}

	function updateConfig(partial: ProjectOptions): void {
		config = partial;
		for (const project of projects.keys()) {
			configure(project);
		}
	}

	async function request<T>(
		operation: Exclude<Operation, 'diagnostics'>,
		uri: string,
		params: unknown,
		token: CancellationToken,
		empty: T,
	): Promise<T> {
		if (token.isCancellationRequested) {
			throw new ResponseError(-32800, 'Request cancelled');
		}
		if (config.disable || !documents.get(uri)) {
			return empty;
		}
		const session = sessionFor(uri);
		if (!session || session.settings.disable) {
			return empty;
		}
		const task = session.request(operation, uri, params);
		const subscription = token.onCancellationRequested(task.cancel);
		try {
			return (await task.promise) as T;
		} catch (error) {
			if (error instanceof AnalysisCancelled) {
				throw new ResponseError(error.code, error.message);
			}
			throw error;
		} finally {
			subscription.dispose();
		}
	}

	connection.onInitialize((params) => {
		workspaceRoot = resolveWorkspaceRoot(params);
		metadata = params.capabilities.experimental?.litlupe === 1;
		documentChanges = params.capabilities.workspace?.workspaceEdit?.documentChanges === true;
		// Earlier LitLupe bridges inherit IDEA's general capability but only read changes for rename.
		versionedRename =
			documentChanges &&
			(!metadata || params.capabilities.experimental?.litlupeRenameDocumentChanges === true);
		configurationSupported = params.capabilities.workspace?.configuration === true;
		dynamicWatchedFiles =
			params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration === true;
		updateConfig(readPartial(params.initializationOptions));
		return {
			serverInfo: { name: 'LitLupe', version: manifest.version },
			capabilities: {
				// LSP has no standard static server capability for watched files; static clients use this advertised glob.
				experimental: dynamicWatchedFiles
					? undefined
					: { litWatchedFiles: { watchers: [{ globPattern: WATCHED_FILES_GLOB }] } },
				textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental, save: true },
				completionProvider: {
					resolveProvider: true,
					triggerCharacters: ['<', '.', '@', '-', '"', "'", ' ', '/'],
				},
				hoverProvider: true,
				definitionProvider: true,
				renameProvider: true,
				codeActionProvider: true,
			},
		};
	});
	connection.onInitialized(() => {
		if (dynamicWatchedFiles) {
			void connection.client
				.register(DidChangeWatchedFilesNotification.type, {
					watchers: [{ globPattern: WATCHED_FILES_GLOB }],
				})
				.catch((error) => {
					connection.console.warn(logErrorMessage(error));
					dynamicWatchedFiles = false;
					for (const [uri, buffer] of buffers) {
						findOwner(uri, buffer.file);
					}
					for (const [project, state] of projects) {
						watchSettings(project, state);
						watchInputs(project, state);
					}
				});
		}
		if (configurationSupported) {
			void connection.workspace
				.getConfiguration({ section: CONFIGURATION_SECTION })
				.then((value) => {
					if (shuttingDown) {
						return;
					}
					const partial = readPartial(value);
					if (Object.keys(partial).length) {
						updateConfig(partial);
					}
				})
				.catch((error) => connection.console.error(logErrorMessage(error)));
		}
	});
	connection.onDidChangeConfiguration((change) => updateConfig(readPartial(change.settings)));

	function routeChange(file: string, created: boolean): string[] {
		if (path.basename(file) === '.litluperc.json') {
			for (const project of projects.keys()) {
				if (configPaths(path.dirname(project), workspaceRoot).includes(file)) {
					configure(project);
				}
			}
			return [];
		}
		const key = fileIdentity(file);
		const isConfig = isProjectConfig(file);
		if (isConfig) {
			for (const uri of buffers.keys()) {
				sessionFor(uri);
			}
		}
		const owner = isConfig ? undefined : findProjectConfig(file);
		return [...projects]
			.filter(([project, state]) => {
				if (state.configFiles.has(file)) {
					configure(project);
					return false;
				}
				// A deleted child config is not an input of its new parent just because it is nearby.
				return (
					owner === project ||
					state.inputs.has(key) ||
					state.aliases.has(file) ||
					(created && !isConfig && file.startsWith(path.dirname(project) + path.sep))
				);
			})
			.map(([project]) => project);
	}

	connection.onDidChangeWatchedFiles(({ changes }) => {
		const batches = new Map<string, typeof changes>();
		for (const change of changes) {
			const file = filePathFromUri(change.uri);
			if (!file) {
				continue;
			}
			for (const project of routeChange(file, change.type === 1)) {
				const batch = batches.get(project) ?? [];
				batch.push(change);
				batches.set(project, batch);
			}
		}
		for (const [project, batch] of batches) {
			projects.get(project)?.session.changedFiles(batch);
		}
	});

	function notifyConsumers({ file, key, owner, snapshot }: OpenBuffer, opened = false) {
		for (const [project, state] of projects) {
			if (project === owner) {
				continue;
			}
			if (state.inputs.has(key)) {
				state.session.importChanged();
			} else if (
				opened &&
				!dynamicWatchedFiles &&
				state.active !== 'typescript6' &&
				file.startsWith(path.dirname(project) + path.sep)
			) {
				// A newly created nested file may satisfy a previously unresolved import.
				state.session.changedFiles([{ uri: snapshot.uri, type: 1 }]);
			}
		}
	}

	documents.onDidChangeContent(({ document }) => {
		const { uri, version, languageId } = document;
		const file = filePathFromUri(uri);
		if (!file) {
			return;
		}
		const previous = buffers.get(uri);
		const buffer = {
			file,
			key: previous?.key ?? fileIdentity(file),
			owner: previous?.owner,
			snapshot: { uri, version, languageId, text: document.getText() },
		};
		buffers.set(uri, buffer);
		sessionFor(uri, true);
		notifyConsumers(buffer, !previous);
	});
	documents.onDidSave(({ document }) => sessionFor(document.uri));
	documents.onDidClose(({ document }) => {
		const buffer = buffers.get(document.uri);
		buffers.delete(document.uri);
		routing.update(document.uri, []);
		if (buffer?.owner) {
			releaseDocument(buffer.owner, document.uri);
		}
		if (buffer) {
			notifyConsumers(buffer);
		}
		connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
	});
	connection.onCompletion((params, token) =>
		request<CompletionList>('completion', params.textDocument.uri, params, token, {
			isIncomplete: false,
			items: [],
		}),
	);
	connection.onCompletionResolve((item, token) => {
		const data = item.data as { uri?: string; version?: number } | undefined;
		if (data?.uri && data.version !== documents.get(data.uri)?.version) {
			throw new ResponseError(-32801, 'Completion belongs to an older document version');
		}
		return data?.uri ? request<CompletionItem>('resolve', data.uri, item, token, item) : item;
	});
	connection.onHover((params, token) =>
		request<Hover | null>('hover', params.textDocument.uri, params, token, null),
	);
	connection.onDefinition((params, token) =>
		request<Location[] | null>('definition', params.textDocument.uri, params, token, null),
	);
	connection.onRenameRequest(async (params, token) => {
		const plan = await request<RenamePlan | null>(
			'rename',
			params.textDocument.uri,
			params,
			token,
			null,
		);
		return plan && renameWorkspaceEdit(plan, params.newName, documents.all(), versionedRename);
	});
	connection.onCodeAction((params, token) =>
		request<CodeAction[]>(
			'codeAction',
			params.textDocument.uri,
			{ ...params, documentChanges },
			token,
			[],
		),
	);
	connection.onSignatureHelp(() => ({ signatures: [] }));
	connection.onShutdown(async () => {
		shuttingDown = true;
		watchers.close();
		routing.close();
		for (const state of projects.values()) {
			state.configWatch.close();
		}
		await Promise.all(
			[...projects.values()].map((state) => state.session.dispose()).concat([...closingWorkers]),
		);
		projects.clear();
	});
	documents.listen(connection);
	connection.listen();
}

function isProjectConfig(file: string): boolean {
	return /^(?:ts|js)config\.json$/.test(path.basename(file));
}

function logErrorMessage(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).replace(/^(?:Error:\s*)+/, '');
}

function configChanges(
	previous: Map<string, string | undefined>,
	current: Map<string, string | undefined>,
): FileEvent[] {
	const changes: FileEvent[] = [];
	for (const [file, text] of current) {
		if (previous.has(file) && previous.get(file) !== text) {
			changes.push({
				uri: pathToFileURL(file).href,
				type: text === undefined ? 3 : previous.get(file) === undefined ? 1 : 2,
			});
		}
	}
	return changes;
}
