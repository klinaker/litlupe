import type { LitLupeConfig } from '@litlupe/analyzer';
import type ts from 'typescript';
import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

import {
	LitLupeLoggerLevel,
	makeConfig,
	readLitLupeConfigFromCompilerOptions,
	VERSION,
} from '@litlupe/analyzer';
import {
	mergeConfig,
	readConfig,
	watchConfig,
	type ProjectOptions,
} from '@litlupe/analyzer/config';
import { VERSION as WCA_VERSION } from '@litlupe/web-component-analyzer';
import { fileURLToPath } from 'url';

import { decorateLanguageService } from './decorate-language-service.js';
import { LitLupePluginContext } from './ts-plugin/litlupe-plugin-context.js';
import { LitLupeTsPlugin } from './ts-plugin/ts-plugin.js';

// Share the upstream marker so whichever Lit plugin loads first handles diagnostics.
const litLupePluginSymbol = Symbol.for('__tsHtmlPlugin__');
const dirname = fileURLToPath(new URL('.', import.meta.url));

/**
 * Export a function for the ts-service to initialize our plugin.
 * @param typescript
 */
export function init({ typescript }: { typescript: typeof ts }): tsServer.server.PluginModule {
	const refreshers = new Set<LitLupeTsPlugin['refresh']>();
	let host: ProjectOptions | undefined;

	return {
		create: (info: tsServer.server.PluginCreateInfo) => {
			// tsserver passes the plugin entry itself, unless configurePlugin supplied an override.
			const current = () => readLitLupeConfigFromCompilerOptions(info.project.getCompilerOptions());
			const initial = current();
			// A globally loaded plugin stays active even if a project removes its local entry.
			const global = info.project.projectService.globalPlugins?.includes(info.config.name);
			const direct: ProjectOptions | undefined = initial || global ? undefined : info.config;
			const override: ProjectOptions =
				host ?? (!direct && initial !== info.config ? info.config : {});
			// A config reload creates a fresh plugin module around the same language service.
			const previous = Reflect.get(info.languageService, litLupePluginSymbol);
			if (previous != null) {
				if (previous instanceof LitLupeTsPlugin) {
					refreshers.add(previous.refresh);
					previous.refresh(override);
				}
				return info.languageService;
			}

			// Extend existing language service with the plugin functions
			try {
				const context = new LitLupePluginContext({
					ts: typescript,
					getProgram: () => {
						return info.languageService.getProgram()!;
					},
					getProject: () => {
						return info.project;
					},
				});

				const logger = context.logger;
				logger.setTsServerLogging(info.project.projectService.logger);
				let printDebugOnce: (() => void) | undefined = () => {
					if (logger.level >= LitLupeLoggerLevel.DEBUG) {
						logger.debug(`LitLupe: ${VERSION}`);
						logger.debug(`Web Component Analyzer: ${WCA_VERSION}`);
						logger.debug(`Running Typescript: ${typescript.version}`);
						logger.debug(`DIRNAME: ${dirname}`);
						printDebugOnce = undefined;
					}
				};

				const directory = info.project.getCurrentDirectory();
				let shared: ProjectOptions = {};
				let explicit = override;
				const refresh = (next = explicit) => {
					explicit = next;
					try {
						shared = readConfig(directory);
					} catch (error) {
						info.project.projectService.logger.info?.(String(error));
					}
					context.updateConfig(
						makeConfig(mergeConfig({ cwd: directory }, direct, current(), shared, explicit)),
					);
					printDebugOnce?.();
				};
				refresh();

				logger.verbose('Starting @litlupe/ts-plugin...');

				const plugin = new LitLupeTsPlugin(info.languageService, context, refresh);

				const decoratedService = decorateLanguageService(
					info.languageService,
					plugin,
					() => context.config.disable || (!global && initial != null && current() == null),
				);

				// Save that we've extended this service to prevent extending it again
				Reflect.set(decoratedService, litLupePluginSymbol, plugin);

				refreshers.add(refresh);
				const stop = watchConfig(directory, () => {
					refresh();
					context.project?.refreshDiagnostics?.();
				});
				decoratedService.dispose = () => {
					stop();
					refreshers.delete(refresh);
					info.languageService.dispose?.();
				};
				return decoratedService;
			} catch (e) {
				info.project.projectService.logger.info?.(
					'Failed to start @litlupe/ts-plugin: ' + String(e),
				);

				return info.languageService;
			}
		},

		/**
		 * Unfortunately this function isn't called with configuration from tsconfig.json
		 * @param externalConfig
		 */
		onConfigurationChanged(externalConfig?: Partial<LitLupeConfig>) {
			host = externalConfig ?? {};
			for (const refresh of refreshers) {
				refresh(host);
			}
		},
	};
}
