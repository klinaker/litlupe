import chalk from 'chalk';
import { appendFileSync, writeFileSync } from 'fs';

import type { CompilerFileInfo as SourceFile, LitCompiler } from '../analyze/compiler-interface.js';
import type { LitLupeConfig } from '../analyze/litlupe-config.js';
import type { AnalysisStats, DiagnosticFormatter } from './format/diagnostic-formatter.js';
import type { FormatterFormat, LitLupeCliConfig } from './litlupe-cli-config.js';

import { DefaultLitLupeContext } from '../analyze/default-litlupe-context.js';
import { makeConfig } from '../analyze/litlupe-config.js';
import { LitLupe } from '../analyze/litlupe.js';
import { readLitLupeConfigFromTsConfig } from '../analyze/typescript6-compiler.js';
import { analyzeGlobs } from './analyze-globs.js';
import { CodeDiagnosticFormatter } from './format/code-diagnostic-formatter.js';
import { ListDiagnosticFormatter } from './format/list-diagnostic-formatter.js';
import { MarkdownDiagnosticFormatter } from './format/markdown-formatter.js';

function printText(text: string, config: LitLupeCliConfig) {
	if (config.outFile != null) {
		appendFileSync(config.outFile, text);
	} else {
		console.log(text);
	}
}

/**
 * Executes the configuration and returns a boolean indicating if the command ran successfully.
 * @param globs
 * @param cliConfig
 */
export async function analyzeCommand(
	globs: string[],
	cliConfig: LitLupeCliConfig,
): Promise<boolean> {
	let compiler: LitCompiler | undefined = undefined;
	const context = new DefaultLitLupeContext({
		compiler: { withOperation: (callback) => compiler!.withOperation(callback) },
	});

	// Read config from tsconfig.json
	const configFromTS = readLitLupeConfigFromTsConfig() || {};

	// Read config from the CLI options
	const configFromCLI = readLitLupeConfigFromCliConfig(cliConfig);

	// Make seed where options from CLI takes precedence over options from "tsconfig.json"
	const configSeed = {
		...configFromTS,
		...configFromCLI,

		// Also merge rules deep
		rules: {
			...configFromTS.rules,
			...configFromCLI.rules,
		},
	};

	// Generate final config based on CLI and "tsconfig.json"
	const tsPluginConfig = makeConfig(configSeed);

	// Set the config on the context
	context.updateConfig(tsPluginConfig);

	// Debug config
	context.logger.verbose('LitLupe Configuration', tsPluginConfig);

	const analyzer = new LitLupe(context);

	const stats: AnalysisStats = {
		errors: 0,
		warnings: 0,
		filesWithProblems: 0,
		totalFiles: 0,
		diagnostics: 0,
	};

	const formatter = getFormatter(cliConfig.format || 'code');

	const timeMap = new Map<string, number>();

	await analyzeGlobs(globs, cliConfig, {
		didExpandGlobs(filePaths: string[]): void {
			if (filePaths.length === 0) {
				console.log(`\n${chalk.red("  ✖ Couldn't find any files to analyze")}`);
			} else {
				console.log(`Analyzing ${filePaths.length} file${filePaths.length === 1 ? '' : 's'}...`);
			}
		},
		willAnalyzeFiles(filePaths: string[]): void {
			// Prepare output file
			if (cliConfig.outFile != null) {
				writeFileSync(cliConfig.outFile, '');
			}
		},
		analyzeSourceFile(file: SourceFile, options: { compiler: LitCompiler }): void | boolean {
			compiler = options.compiler;

			if (cliConfig.debug) {
				console.log(`Analyzing ${file.fileName}...`);
			}

			const timeStart = Date.now();

			// Get all diagnostics in the source file (errors and warnings)
			let diagnostics = analyzer.getDiagnosticsInFile(file.fileName);

			const time = Date.now() - timeStart;
			timeMap.set(file.fileName, time);

			// Filter all diagnostics by "error" if "quiet" option is active
			diagnostics = cliConfig.quiet
				? diagnostics.filter((d) => d.severity === 'error')
				: diagnostics;

			// Print the diagnostic text based on the formatter
			const fileDiagnosticsText = formatter.diagnosticTextForFile(file, diagnostics, cliConfig);
			if (fileDiagnosticsText != null) {
				printText(fileDiagnosticsText, cliConfig);
			}

			// Calculate stats
			stats.diagnostics += diagnostics.length;
			stats.totalFiles += 1;

			// Add stats if there are more than 0 diagnostics
			if (diagnostics.length > 0) {
				stats.errors += diagnostics.reduce((sum, d) => (d.severity === 'error' ? sum + 1 : sum), 0);
				stats.warnings += diagnostics.reduce(
					(sum, d) => (d.severity === 'warning' ? sum + 1 : sum),
					0,
				);
				stats.filesWithProblems += 1;

				// Fail fast if "failFast" is true and the command is not successful
				if (cliConfig.failFast && !isSuccessful(stats, cliConfig)) {
					return false;
				}
			}
		},
	});

	// Print summary text
	const statsText = formatter.report(stats, cliConfig);
	if (statsText != null) {
		printText(statsText, cliConfig);
	}

	// Print debugging
	if (cliConfig.debug) {
		const sortedTimeArray = Array.from(timeMap.entries()).sort(([, timeA], [, timeB]) =>
			timeA > timeB ? 1 : -1,
		);
		console.log(sortedTimeArray.map(([fileName, time]) => `${fileName}: ${time}ms`).join('\n'));
	}

	// Return if this command was successful or not
	return isSuccessful(stats, cliConfig);
}

function getFormatter(format: FormatterFormat): DiagnosticFormatter {
	switch (format) {
		case 'list':
			return new ListDiagnosticFormatter();
		case 'code':
			return new CodeDiagnosticFormatter();
		case 'markdown':
			return new MarkdownDiagnosticFormatter();
		default:
			throw new Error(`Unknown format: '${format}'`);
	}
}

/**
 * Returns a boolean based on a "stats" object that indicates if the command is successful or not.
 * @param stats
 * @param config
 */
function isSuccessful(stats: AnalysisStats, config: LitLupeCliConfig): boolean {
	const maxErrorCount = 0;
	const maxWarningCount = config.maxWarnings != null ? config.maxWarnings : -1;

	if (stats.errors > maxErrorCount) {
		return false;
	}

	if (maxWarningCount !== -1 && stats.warnings > maxWarningCount) {
		return false;
	}

	return true;
}

function readLitLupeConfigFromCliConfig(cliConfig: LitLupeCliConfig): Partial<LitLupeConfig> {
	const config: Partial<LitLupeConfig> = {};

	config.rules = cliConfig.rules;

	// Assign "strict" setting from the CLI command (which overwrites tsconfig rules)
	if (cliConfig.strict != null) {
		config.strict = cliConfig.strict;
	}

	// Assign "logging" based on "debug" option from the CLI command
	if (cliConfig.debug != null) {
		config.logging = cliConfig.debug ? 'verbose' : 'off';
	}

	// Assign "maxProjectImportDepth" setting from the CLI command (which overwrites tsconfig rules)
	if (cliConfig.maxProjectImportDepth != null) {
		config.maxProjectImportDepth = cliConfig.maxProjectImportDepth;
	}

	// Assign "maxNodeModuleImportDepth" setting from the CLI command (which overwrites tsconfig rules)
	if (cliConfig.maxNodeModuleImportDepth != null) {
		config.maxNodeModuleImportDepth = cliConfig.maxNodeModuleImportDepth;
	}

	return config;
}
