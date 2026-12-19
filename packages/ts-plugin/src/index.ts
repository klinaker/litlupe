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

type Refresh = (override?: ProjectOptions) => void;

// tsserver can create a fresh plugin module around the same decorated service on reload.
const registrations = new WeakMap<
	LitLupePluginContext,
	{ refresh: Refresh; owner: Set<Refresh> }
>();

// ESM consumers import the default. tsserver calls the result of require() directly.
// fallow-ignore-next-line duplicate-export-alias
export { init as default, init as 'module.exports' };

const init: ts.server.PluginModuleFactory = ({ typescript }) => {
	const refreshers = new Set<Refresh>();
	let host: ProjectOptions | undefined;

	return {
		create(info) {
			try {
				const current = () =>
					readLitLupeConfigFromCompilerOptions(info.project.getCompilerOptions());
				const initial = current();
				const global = info.project.projectService.globalPlugins?.includes(info.config.name);
				// tsserver passes the project entry itself unless configurePlugin supplied an override.
				const direct: ProjectOptions | undefined = initial || global ? undefined : info.config;
				const override: ProjectOptions =
					host ?? (!direct && initial !== info.config ? info.config : {});
				const marker = Reflect.get(info.languageService, litLupePluginSymbol);
				if (marker != null) {
					const previous = registrations.get(marker);
					if (previous) {
						previous.owner.delete(previous.refresh);
						previous.owner = refreshers;
						refreshers.add(previous.refresh);
						previous.refresh(override);
					}
					return info.languageService;
				}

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
				let explicit = override;
				const refresh: Refresh = (next = explicit) => {
					explicit = next;
					try {
						shared = readConfig(directory);
					} catch (error) {
						info.project.projectService.logger.info?.(String(error));
					}
					const settings = mergeConfig(direct, current(), shared, explicit);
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

				// A local entry can disappear while tsserver keeps the service alive.
				const decoratedService = decorateLanguageService(
					info.languageService,
					context,
					() => context.config.disable || (!global && initial != null && current() == null),
				);
				Reflect.set(decoratedService, litLupePluginSymbol, context);
				const registration = { refresh, owner: refreshers };
				registrations.set(context, registration);

				const stop = watchConfig(directory, () => {
					refresh();
					info.project.refreshDiagnostics?.();
				});
				refreshers.add(refresh);
				decoratedService.dispose = () => {
					stop();
					registrations.delete(context);
					registration.owner.delete(refresh);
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
		onConfigurationChanged(externalConfig?: ProjectOptions) {
			host = externalConfig ?? {};
			for (const refresh of refreshers) {
				refresh(host);
			}
		},
	};
};
