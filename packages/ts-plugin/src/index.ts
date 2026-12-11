import type { LitLupeConfig } from '@litlupe/analyzer';
import type ts from 'typescript';
import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

import {
	LitLupeLoggerLevel,
	makeConfig,
	readLitLupeConfigFromCompilerOptions,
	VERSION,
} from '@litlupe/analyzer';
import { VERSION as WCA_VERSION } from '@litlupe/web-component-analyzer';
import { fileURLToPath } from 'url';

import { decorateLanguageService } from './decorate-language-service.js';
import { logger } from './logger.js';
import { LitLupePluginContext } from './ts-plugin/litlupe-plugin-context.js';
import { LitLupeTsPlugin } from './ts-plugin/ts-plugin.js';

// Share the upstream marker so whichever Lit plugin loads first handles diagnostics.
const litLupePluginSymbol = Symbol.for('__tsHtmlPlugin__');

let context: LitLupePluginContext | undefined = undefined;

const dirname = fileURLToPath(new URL('.', import.meta.url));

/**
 * Export a function for the ts-service to initialize our plugin.
 * @param typescript
 */
export function init({ typescript }: { typescript: typeof ts }): tsServer.server.PluginModule {
	let printDebugOnce: (() => void) | undefined = () => {
		if (logger.level >= LitLupeLoggerLevel.DEBUG) {
			logger.debug(`LitLupe: ${VERSION}`);
			logger.debug(`Web Component Analyzer: ${WCA_VERSION}`);
			logger.debug(`Running Typescript: ${typescript.version}`);
			logger.debug(`DIRNAME: ${dirname}`);
			printDebugOnce = undefined;
		}
	};

	return {
		create: (info: tsServer.server.PluginCreateInfo) => {
			// Check if the language service is already decorated
			if ((info.languageService as any)[litLupePluginSymbol] != null) {
				return info.languageService;
			}
			logger.setTsServerLogging(info.project.projectService.logger);

			// Save the current working directory
			info.config.cwd = info.config.cwd || info.project.getCurrentDirectory();

			// Extend existing language service with the plugin functions
			try {
				context = new LitLupePluginContext({
					ts: typescript,
					getProgram: () => {
						return info.languageService.getProgram()!;
					},
					getProject: () => {
						return info.project;
					},
				});

				context.updateConfig(makeConfig(info.config));

				logger.verbose('Starting @litlupe/ts-plugin...');

				if (printDebugOnce != null) {
					printDebugOnce();
				}

				const plugin = new LitLupeTsPlugin(info.languageService, context);

				const decoratedService = decorateLanguageService(info.languageService, plugin);

				// Save that we've extended this service to prevent extending it again
				(decoratedService as any)[litLupePluginSymbol] = plugin;

				return decoratedService;
			} catch (e) {
				logger.error('@litlupe/ts-plugin crashed while decorating the language service...', e);

				return info.languageService;
			}
		},

		/**
		 * Unfortunately this function isn't called with configuration from tsconfig.json
		 * @param externalConfig
		 */
		onConfigurationChanged(externalConfig?: Partial<LitLupeConfig>) {
			if (context == null || externalConfig == null) {
				return;
			}

			// Manually merge in configuration from "tsconfig.json"
			const compilerOptions = context.project?.getCompilerOptions();
			const tsPluginOptions =
				compilerOptions != null ? readLitLupeConfigFromCompilerOptions(compilerOptions) : undefined;

			// Make seed where options from "external" takes precedence over options from "tsconfig.json"
			const configSeed = {
				...tsPluginOptions,
				...externalConfig,

				// Also merge rules deep
				rules: {
					...tsPluginOptions?.rules,
					...externalConfig.rules,
				},
			};

			context.updateConfig(makeConfig(configSeed));
			if (printDebugOnce != null) {
				printDebugOnce();
			}
		},
	};
}
