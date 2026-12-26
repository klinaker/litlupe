import type {
	Connection,
	CancellationToken,
	FileEvent,
	CompletionItem,
	CompletionList,
	Hover,
	Location,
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
import { existsSync, readFileSync } from 'node:fs';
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
import type { TracingNotificationParams } from './trace-controller.js';
import type { CodeActionPlan, Operation, RenamePlan, WorkerEvent } from './worker-protocol.js';

import manifest from '../package.json' with { type: 'json' };
import {
	customHtmlDataFiles,
	filePathFromUri,
	fileIdentity,
	findProjectConfig,
	CONFIGURATION_SECTION,
	readPartial,
	resolveWorkspaceRoot,
	withWorkspaceCwd,
} from './project-config.js';
import {
	compilerInputs,
	ProjectDocuments,
	isProjectConfig,
	type DocumentProject,
} from './project-documents.js';
import { ProjectScheduler, AnalysisCancelled } from './project-scheduler.js';
import { pollFiles, ProjectWatch } from './project-watch.js';
import { TraceController } from './trace-controller.js';
import { renameWorkspaceEdit, translateCodeActions } from './translate.js';

export { findProjectConfig } from './project-config.js';

export const WATCHED_FILES_GLOB = '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json}';

interface ProjectState extends DocumentProject {
	shared?: ProjectOptions;
	configFiles: Map<string, string | undefined>;
	configWatch: ReturnType<typeof pollFiles>;
}

export function startLitLanguageServer(
	connection: Connection,
	createTransport?: (configFile: string) => TransportFactory,
): void {
	const documents = new TextDocuments(TextDocument);
	const projects = new Map<string, ProjectState>();
	const fallbackProjects = new Set<string>();
	const closingWorkers = new Set<Promise<void>>();
	let config: ProjectOptions = {};
	let workspaceRoot: string | undefined;
	let configurationSupported = false;
	let documentChanges = false;
	let versionedRename = false;
	let staleResolveReturnsItem = false;
	let dynamicWatchedFiles = false;
	let shuttingDown = false;
	let metadata = false;
	const tracing = new TraceController(() => {
		let depth = 0;
		for (const state of projects.values()) {
			depth += state.session.queueDepth;
		}
		return depth;
	});
	const buffers = new ProjectDocuments(
		projects,
		projectSession,
		forget,
		({ uri, version }) => connection.sendDiagnostics({ uri, version, diagnostics: [] }),
		(message) => connection.console.warn(message),
	);
	const watchers = new ProjectWatch(
		(project, event) => projects.get(project)?.session.changedFiles([event]),
		(message) => connection.console.warn(message),
		(dir) => {
			const tracer = tracing.activeTracer;
			tracer?.instant('watch.pollFallback', 'watch', { dir: tracer.sanitizePath(dir) });
		},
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

	function clearProjectDiagnostics(project: string) {
		for (const document of documents.all()) {
			if (buffers.owner(document.uri) === project) {
				connection.sendDiagnostics({
					uri: document.uri,
					version: document.version,
					diagnostics: [],
				});
			}
		}
	}

	function readProjectConfigFiles(
		settings: ProjectOptions,
		files: Map<string, string | undefined>,
	) {
		for (const file of customHtmlDataFiles(settings)) {
			try {
				files.set(file, readFileSync(file, 'utf8'));
			} catch {
				// Keep watching missing data so creating it refreshes the same settings.
				files.set(file, undefined);
			}
		}
		return files;
	}

	function configure(project: string) {
		const state = projects.get(project);
		if (!state) {
			return;
		}
		const tracer = tracing.activeTracer;
		const startUs = tracer?.nowUs();
		const directory = path.dirname(project);
		try {
			state.shared = readConfig(directory, workspaceRoot);
		} catch (error) {
			connection.console.error(logErrorMessage(error));
		}
		const previous = state.configFiles;
		const { plugin, files } = readTsConfig(project);
		const settings = withWorkspaceCwd(mergeConfig(plugin, state.shared, config), workspaceRoot);
		state.configFiles = readProjectConfigFiles(settings, files);
		const wasDisabled = state.session.settings.disable;
		state.session.configure(settings);
		if (settings.disable && !wasDisabled) {
			clearProjectDiagnostics(project);
		}
		publish(project);
		watchSettings(project, state);
		// A client batch, the compiler and polling may observe the same change.
		// Forward it on the first read, even when another settings file triggered it.
		state.session.changedFiles(configChanges(previous, state.configFiles));
		if (tracer && startUs != null) {
			tracer.complete('config.reload', 'config', startUs, {
				project: tracer.sanitizePath(project),
			});
		}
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
				? state.inputs.files().filter((file) => !state.configFiles.has(file))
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

	function createWorkerTransport(project: string): TransportFactory {
		return (receive, failed, compilerBackend) => {
			const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), {
				workerData: {
					configFile: project,
					compilerBackend,
					trace: tracing.workerTraceConfig(),
				},
				stdout: true,
				stderr: true,
			});
			tracing.registerWorker(worker);
			let disposed = false;
			const exited = new Promise<void>((resolve) =>
				worker.once('exit', () => {
					tracing.unregisterWorker(worker);
					resolve();
				}),
			);
			worker.on('message', (event: WorkerEvent) => {
				if (event.type === 'traceAck') {
					tracing.handleWorkerTraceAck(event.requestId, event.error);
					return;
				}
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
						buffers.replaceInputs(project, state, event.files);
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
						state.inputs = compilerInputs();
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

	function projectSession(project: string): ProjectScheduler {
		let state = projects.get(project);
		if (!state) {
			const session = new ProjectScheduler(
				createTransport?.(project) ?? createWorkerTransport(project),
				{
					imports: () => buffers.imports(project),
					diagnostics: (document, result) => {
						if (!shuttingDown && buffers.owner(document.uri) === project) {
							const diagnostics = result as Diagnostic[];
							connection.sendDiagnostics({
								uri: document.uri,
								version: document.version,
								diagnostics,
							});
							tracing.recordDiagnosticsPublished(
								document.uri,
								document.version,
								diagnostics.length,
							);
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
					tracer: tracing.tracer,
					projectLabel: tracing.tracer.sanitizePath(project),
				},
			);
			const configWatch = pollFiles(() => configure(project));
			state = {
				session,
				inputs: compilerInputs(),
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

	function activeSessionForRequest(uri: string) {
		const doc = documents.get(uri);
		if (shuttingDown || config.disable || !doc) {
			return undefined;
		}
		const session = buffers.sessionFor(uri);
		if (!session || session.settings.disable) {
			return undefined;
		}
		return { doc, session };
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
		const target = activeSessionForRequest(uri);
		if (!target) {
			return empty;
		}
		const tracer = tracing.activeTracer;
		const startUs = tracer?.nowUs();
		const task = target.session.request(operation, uri, params);
		const subscription = token.onCancellationRequested(task.cancel);
		let outcome: 'ok' | 'cancelled' | 'stale' | 'error' = 'ok';
		try {
			return (await task.promise) as T;
		} catch (error) {
			if (error instanceof AnalysisCancelled) {
				outcome = error.code === -32801 ? 'stale' : 'cancelled';
				throw new ResponseError(error.code, error.message);
			}
			outcome = 'error';
			throw error;
		} finally {
			subscription.dispose();
			if (tracer && startUs != null) {
				tracer.complete(`lsp.${operation}`, 'lsp', startUs, {
					file: tracer.sanitizePath(uri),
					documentVersion: target.doc.version,
					outcome,
				});
			}
		}
	}

	connection.onInitialize((params) => {
		workspaceRoot = resolveWorkspaceRoot(params);
		tracing.setRootDir(workspaceRoot);
		metadata = params.capabilities.experimental?.litlupe === 1;
		documentChanges = params.capabilities.workspace?.workspaceEdit?.documentChanges === true;
		// Earlier LitLupe bridges inherit IDEA's general capability but only read changes for rename.
		versionedRename =
			documentChanges &&
			(!metadata || params.capabilities.experimental?.litlupeRenameDocumentChanges === true);
		staleResolveReturnsItem =
			params.capabilities.experimental?.litlupeStaleResolveReturnsItem === true;
		configurationSupported = params.capabilities.workspace?.configuration === true;
		dynamicWatchedFiles =
			params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration === true;
		buffers.setClientWatches(dynamicWatchedFiles);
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
		if (tracing.tracer.isActive) {
			void connection.sendNotification('litlupe/tracingStatus', tracing.currentStatus());
		}
		if (dynamicWatchedFiles) {
			void connection.client
				.register(DidChangeWatchedFilesNotification.type, {
					watchers: [{ globPattern: WATCHED_FILES_GLOB }],
				})
				.catch((error) => {
					connection.console.warn(logErrorMessage(error));
					dynamicWatchedFiles = false;
					buffers.setClientWatches(false);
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
			buffers.refreshOwners();
		} else {
			buffers.refreshIdentity(file, key);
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
					state.inputs.contains(key, file) ||
					(created && !isConfig && file.startsWith(path.dirname(project) + path.sep))
				);
			})
			.map(([project]) => project);
	}

	connection.onDidChangeWatchedFiles(({ changes }) => {
		const tracer = tracing.activeTracer;
		const startUs = tracer?.nowUs();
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
		if (tracer && startUs != null) {
			tracer.complete('watch.batch', 'watch', startUs, {
				fileCount: changes.length,
				projectCount: batches.size,
			});
		}
	});

	connection.onNotification('litlupe/tracing', (params: TracingNotificationParams) => {
		if (!params || typeof params.action !== 'string') {
			return;
		}
		void tracing.handleNotification(params).then((status) => {
			if (!shuttingDown) {
				void connection.sendNotification('litlupe/tracingStatus', status);
			}
		});
	});

	documents.onDidChangeContent(({ document }) => {
		const { uri, version, languageId } = document;
		tracing.recordEdit(uri, version);
		buffers.update({ uri, version, languageId, text: document.getText() });
	});
	documents.onDidSave(({ document }) => buffers.sessionFor(document.uri));
	documents.onDidClose(({ document }) => {
		tracing.clearEdit(document.uri);
		buffers.close(document.uri);
		connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
	});
	connection.onCompletion((params, token) =>
		request<CompletionList>('completion', params.textDocument.uri, params, token, {
			isIncomplete: false,
			items: [],
		}),
	);
	connection.onCompletionResolve(async (item, token) => {
		const data = item.data as { uri?: string; version?: number } | undefined;
		if (!data?.uri) {
			return item;
		}
		if (data.version !== documents.get(data.uri)?.version) {
			if (staleResolveReturnsItem) {
				return item;
			}
			throw new ResponseError(-32801, 'Completion belongs to an older document version');
		}
		try {
			return await request<CompletionItem>('resolve', data.uri, item, token, item);
		} catch (error) {
			if (staleResolveReturnsItem && error instanceof ResponseError && error.code === -32801) {
				return item;
			}
			throw error;
		}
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
	connection.onCodeAction(async (params, token) => {
		const plan = await request<CodeActionPlan | null>(
			'codeAction',
			params.textDocument.uri,
			params,
			token,
			null,
		);
		return translateCodeActions(plan, documents.all(), documentChanges);
	});
	connection.onSignatureHelp(() => ({ signatures: [] }));
	connection.onShutdown(async () => {
		shuttingDown = true;
		watchers.close();
		buffers.dispose();
		for (const state of projects.values()) {
			state.configWatch.close();
		}
		await Promise.all(
			[...projects.values()].map((state) => state.session.dispose()).concat([...closingWorkers]),
		);
		projects.clear();
		tracing.dispose();
	});
	documents.listen(connection);
	connection.listen();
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
