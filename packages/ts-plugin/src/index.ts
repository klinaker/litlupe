import type { LitLupeConfig } from '@litlupe/analyzer';
import type ts from 'typescript';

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

import { LitLupePluginContext } from './ts-plugin/litlupe-plugin-context.js';
import { decorateLanguageService } from './ts-plugin/ts-plugin.js';

// Share the upstream marker so whichever Lit plugin loads first handles diagnostics.
const litLupePluginSymbol = Symbol.for('__tsHtmlPlugin__');

// ESM consumers import the default. tsserver calls the result of require() directly.
// fallow-ignore-next-line duplicate-export-alias
export { init as default, init as 'module.exports' };

const init: ts.server.PluginModuleFactory = ({ typescript }) => {
	const refreshers = new Set<() => void>();
	let host: Partial<LitLupeConfig> = {};

	return {
		create(info) {
			if (Reflect.get(info.languageService, litLupePluginSymbol) != null) {
				return info.languageService;
			}

			try {
				const directory = info.project.getCurrentDirectory();
				const context = new LitLupePluginContext({
					ts: typescript,
					getProgram: () => info.languageService.getProgram()!,
					getProject: () => info.project,
				});
				const logger = context.logger;
				logger.setTsServerLogging(info.project.projectService.logger);
				let loggedVersions = false;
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
					const settings = mergeConfig(info.config, pluginSettings, shared, host);
					settings.cwd ||= directory;
					context.updateConfig(makeConfig(settings));
					if (!loggedVersions && logger.level >= LitLupeLoggerLevel.DEBUG) {
						logger.debug(`LitLupe: ${VERSION}`);
						logger.debug(`Running TypeScript: ${typescript.version}`);
						logger.debug(`DIRNAME: ${import.meta.dirname}`);
						loggedVersions = true;
					}
				};
				refresh();

				logger.verbose('Starting @litlupe/ts-plugin...');

				const decoratedService = decorateLanguageService(info.languageService, context);
				Reflect.set(decoratedService, litLupePluginSymbol, context);

				const stop = watchConfig(directory, () => {
					refresh();
					info.project.refreshDiagnostics?.();
				});
				refreshers.add(refresh);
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
};
