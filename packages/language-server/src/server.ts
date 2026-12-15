import type {
	Connection,
	CancellationToken,
	CompletionItem,
	CompletionList,
	Hover,
	Location,
	CodeAction,
	Diagnostic,
} from 'vscode-languageserver/node';

import {
	readLitLupeConfigFromCompilerOptions,
	readConfig,
	makeConfig,
	mergeConfig,
	configPaths,
	watchConfig,
	type ProjectOptions,
} from '@litlupe/analyzer/config';
import { parse } from 'jsonc-parser';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
	TextDocuments,
	TextDocumentSyncKind,
	ResponseError,
	DidChangeWatchedFilesNotification,
} from 'vscode-languageserver/node';

import type { TransportFactory } from './project-scheduler.js';
import type { Operation, RenamePlan, WorkerEvent } from './worker-protocol.js';

import manifest from '../package.json' with { type: 'json' };
import {
	filePathFromUri,
	findProjectConfig,
	CONFIGURATION_SECTION,
	readPartial,
	resolveWorkspaceRoot,
	withWorkspaceCwd,
} from './project-config.js';
import { ProjectScheduler, AnalysisCancelled } from './project-scheduler.js';
import { ProjectWatch } from './project-watch.js';
import { renameWorkspaceEdit } from './translate.js';

export { findProjectConfig } from './project-config.js';

export const WATCHED_FILES_GLOB = '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json}';

interface ProjectState {
	session: ProjectScheduler;
	active?: string;
	shared?: ProjectOptions;
	stop?: () => void;
	inputs: Set<string>;
}

export function startLitLanguageServer(
	connection: Connection,
	createTransport?: (configFile: string) => TransportFactory,
): void {
	const documents = new TextDocuments(TextDocument);
	const projects = new Map<string, ProjectState>();
	const documentProjects = new Map<string, string>();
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
	const watchers = new ProjectWatch(
		(project, event) => {
			if (filePathFromUri(event.uri) === project) {
				configure(project);
			}
			projects.get(project)?.session.changedFiles([event]);
		},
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
		let plugin: ProjectOptions | undefined;
		try {
			const options = parse(readFileSync(project, 'utf8'), [], {
				allowTrailingComma: true,
			})?.compilerOptions;
			if (options) {
				plugin = readLitLupeConfigFromCompilerOptions(options);
			}
		} catch (error) {
			connection.console.warn(logErrorMessage(error));
		}
		const settings = withWorkspaceCwd(mergeConfig(plugin, state.shared, config), workspaceRoot);
		state.session.configure(settings);
		if (settings.disable) {
			for (const document of documents.all()) {
				if (documentProjects.get(document.uri) === project) {
					connection.sendDiagnostics({
						uri: document.uri,
						version: document.version,
						diagnostics: [],
					});
				}
			}
		}
		publish(project);
	}

	function watchSettings(project: string, state: ProjectState) {
		if (!dynamicWatchedFiles && !state.stop) {
			state.stop = watchConfig(path.dirname(project), () => configure(project), workspaceRoot);
		}
	}

	function forget(project: string) {
		const state = projects.get(project);
		if (!state) {
			return;
		}
		projects.delete(project);
		state.stop?.();
		watchers.update(project, []);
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
				if (event.type === 'changed' && event.configChanged) {
					configure(project);
				}
				if (event.type === 'inputs') {
					if (state) {
						state.inputs = new Set(event.files);
					}
					watchers.update(project, event.files, dynamicWatchedFiles ? workspaceRoot : undefined);
					return;
				}
				if ((event.type === 'ready' || event.type === 'fallback') && state) {
					state.active =
						event.type === 'ready' ? (event.backend ?? compilerBackend) : 'typescript6';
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
						state.active = undefined;
					}
					watchers.update(project, []);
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

	function sessionFor(uri: string): ProjectScheduler | undefined {
		const file = filePathFromUri(uri);
		const project = file == null ? undefined : findProjectConfig(file);
		if (!project || shuttingDown) {
			return undefined;
		}
		const previous = documentProjects.get(uri);
		if (previous && previous !== project) {
			projects.get(previous)?.session.close(uri);
		}
		documentProjects.set(uri, project);
		let state = projects.get(project);
		if (!state) {
			const session = new ProjectScheduler(
				createTransport?.(project) ?? createWorkerTransport(project),
				{
					diagnostics: (document, result) => {
						if (!shuttingDown) {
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
			state = { session, inputs: new Set() };
			projects.set(project, state);
			configure(project);
			watchSettings(project, state);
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
				textDocumentSync: TextDocumentSyncKind.Incremental,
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
					for (const [project, state] of projects) {
						watchSettings(project, state);
						watchers.update(project, [...state.inputs]);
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
	connection.onDidChangeWatchedFiles(({ changes }) => {
		const batches = new Map<string, typeof changes>();
		for (const change of changes) {
			const file = filePathFromUri(change.uri);
			if (!file) {
				continue;
			}
			if (path.basename(file) === '.litluperc.json') {
				for (const project of projects.keys()) {
					if (configPaths(path.dirname(project), workspaceRoot).includes(file)) {
						configure(project);
					}
				}
				continue;
			}
			const owner = findProjectConfig(file);
			for (const [project, state] of projects) {
				if (project === file) {
					configure(project);
				}
				if (project !== file && owner !== project && !state.inputs.has(file)) {
					continue;
				}
				const batch = batches.get(project) ?? [];
				batch.push(change);
				batches.set(project, batch);
			}
		}
		for (const [project, batch] of batches) {
			projects.get(project)?.session.changedFiles(batch);
		}
	});
	documents.onDidChangeContent(({ document }) => {
		const session = sessionFor(document.uri);
		if (session) {
			session.update({
				uri: document.uri,
				version: document.version,
				languageId: document.languageId,
				text: document.getText(),
			});
		} else {
			connection.sendDiagnostics({ uri: document.uri, version: document.version, diagnostics: [] });
		}
	});
	documents.onDidClose(({ document }) => {
		const project = documentProjects.get(document.uri);
		if (project) {
			projects.get(project)?.session.close(document.uri);
		}
		documentProjects.delete(document.uri);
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
		const openUris = new Set(documents.keys());
		const plan = await request<RenamePlan | null>(
			'rename',
			params.textDocument.uri,
			{ ...params, openUris },
			token,
			null,
		);
		if (documents.keys().some((uri) => !openUris.has(uri))) {
			return null;
		}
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
		for (const state of projects.values()) {
			state.stop?.();
		}
		await Promise.all(
			[...projects.values()].map((state) => state.session.dispose()).concat([...closingWorkers]),
		);
		projects.clear();
	});
	documents.listen(connection);
	connection.listen();
}

function logErrorMessage(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).replace(/^(?:Error:\s*)+/, '');
}
