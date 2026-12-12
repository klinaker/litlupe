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
	const refreshers = new Set<() => void>();
	let host: Partial<LitLupeConfig> = {};

	return {
		create: (info: tsServer.server.PluginCreateInfo) => {
			// Check if the language service is already decorated
			if ((info.languageService as any)[litLupePluginSymbol] != null) {
				return info.languageService;
			}

			// Save the current working directory
			info.config.cwd = info.config.cwd || info.project.getCurrentDirectory();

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
				const refresh = () => {
					try {
						shared = readConfig(directory);
					} catch (error) {
						info.project.projectService.logger.info?.(String(error));
					}
					const pluginSettings = readLitLupeConfigFromCompilerOptions(
						info.project.getCompilerOptions(),
					);
					context.updateConfig(makeConfig(mergeConfig(info.config, pluginSettings, shared, host)));
					printDebugOnce?.();
				};
				refresh();

				logger.verbose('Starting @litlupe/ts-plugin...');

				const plugin = new LitLupeTsPlugin(info.languageService, context);

				const decoratedService = decorateLanguageService(info.languageService, plugin);

				// Save that we've extended this service to prevent extending it again
				(decoratedService as any)[litLupePluginSymbol] = plugin;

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
				refresh();
			}
		},
	};
}
