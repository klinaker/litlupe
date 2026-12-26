import chalk from 'chalk';
import { appendFileSync, writeFileSync } from 'fs';

import type { LitLupeConfig } from '../analyze/litlupe-config.js';
import type { CliProject } from './cli-project.js';
import type { AnalysisStats, DiagnosticFormatter } from './format/diagnostic-formatter.js';
import type { FormatterFormat, LitLupeCliConfig } from './litlupe-cli-config.js';

import { makeConfig, mergeConfig, readConfig } from '../../config.js';
import { DefaultLitLupeContext } from '../analyze/default-litlupe-context.js';
import { LitLupe } from '../analyze/litlupe.js';
import { PerfTracer } from '../analyze/perf-tracer.js';
import { expandGlobs } from './analyze-globs.js';
import { withCliProject } from './cli-project.js';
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
	const shared = readConfig(process.cwd());
	if (shared.disable) {
		return true;
	}
	const { files: matches, missing } = await expandGlobs(globs);
	const files = [...new Set(matches)].sort();
	if (cliConfig.debug) {
		console.log(files);
	}
	return withCliProject(files, cliConfig.debug, (project) => {
		const config = makeConfig(
			mergeConfig(project.config, shared, readLitLupeConfigFromCliConfig(cliConfig)),
		);
		if (config.disable) {
			return true;
		}
		if (missing.length > 0) {
			console.error(chalk.red(`Input not found: ${missing.join(', ')}`));
			return false;
		}
		if (project.files.length === 0) {
			console.error(chalk.red("Couldn't find any files to analyze"));
			return false;
		}
		return analyzeFiles(project, config, cliConfig);
	});
}

function analyzeFiles(
	project: CliProject,
	tsPluginConfig: LitLupeConfig,
	cliConfig: LitLupeCliConfig,
): boolean {
	const traceDir = process.env.LITLUPE_TRACE?.trim();
	const tracer = traceDir
		? new PerfTracer({ dir: traceDir, rootDir: process.cwd(), observeRuntime: true })
		: undefined;
	if (tracer) {
		tracer.metadata('process_name', { name: 'litlupe-cli' });
		tracer.metadata('thread_name', { name: 'main' });
	}
	try {
		return runAnalyzeFiles(project, tsPluginConfig, cliConfig, tracer);
	} finally {
		tracer?.dispose();
	}
}

function getDiagnosticsForCliFile(
	analyzer: LitLupe,
	fileName: string,
	tracer: PerfTracer | undefined,
) {
	if (!tracer) {
		return analyzer.getDiagnosticsInFile(fileName);
	}
	tracer.beginJobScope();
	const startUs = tracer.nowUs();
	let diagnosticCount = 0;
	try {
		const diagnostics = analyzer.getDiagnosticsInFile(fileName);
		diagnosticCount = diagnostics.length;
		return diagnostics;
	} finally {
		const { rules, compilerRpc } = tracer.endJobScope();
		tracer.complete('cli.diagnostics', 'cli', startUs, {
			file: tracer.sanitizePath(fileName),
			diagnosticCount,
			rules,
			compilerRpc,
		});
	}
}

function recordCliDiagnostics(
	project: CliProject,
	fileName: string,
	diagnostics: ReturnType<LitLupe['getDiagnosticsInFile']>,
	formatter: DiagnosticFormatter,
	cliConfig: LitLupeCliConfig,
	stats: AnalysisStats,
): void {
	const file = project.compiler.withOperation((operation) =>
		operation.fileInfo(operation.sourceFile(fileName)!),
	);
	const text = formatter.diagnosticTextForFile(file, diagnostics, cliConfig);
	if (text != null) {
		printText(text, cliConfig);
	}
	stats.errors += diagnostics.reduce((sum, d) => (d.severity === 'error' ? sum + 1 : sum), 0);
	stats.warnings += diagnostics.reduce((sum, d) => (d.severity === 'warning' ? sum + 1 : sum), 0);
	stats.filesWithProblems += 1;
}

function printCliDebugTimings(timeMap: Map<string, number>) {
	const sorted = Array.from(timeMap.entries()).sort(([, a], [, b]) => (a > b ? 1 : -1));
	console.log(sorted.map(([fileName, time]) => `${fileName}: ${time}ms`).join('\n'));
}

function processCliFile(
	project: CliProject,
	analyzer: LitLupe,
	fileName: string,
	formatter: DiagnosticFormatter,
	cliConfig: LitLupeCliConfig,
	stats: AnalysisStats,
	timeMap: Map<string, number>,
	tracer: PerfTracer | undefined,
): boolean {
	if (cliConfig.debug) {
		console.log(`Analyzing ${fileName}...`);
	}
	const timeStart = Date.now();
	const raw = getDiagnosticsForCliFile(analyzer, fileName, tracer);
	timeMap.set(fileName, Date.now() - timeStart);
	const diagnostics = cliConfig.quiet ? raw.filter((d) => d.severity === 'error') : raw;
	stats.diagnostics += diagnostics.length;
	stats.totalFiles += 1;
	if (diagnostics.length > 0) {
		recordCliDiagnostics(project, fileName, diagnostics, formatter, cliConfig, stats);
		return !(cliConfig.failFast && !isSuccessful(stats, cliConfig));
	}
	return true;
}

function runAnalyzeFiles(
	project: CliProject,
	tsPluginConfig: LitLupeConfig,
	cliConfig: LitLupeCliConfig,
	tracer: PerfTracer | undefined,
): boolean {
	const context = new DefaultLitLupeContext({ compiler: project.compiler, tracer });
	// All input files share one immutable program for the duration of this run.
	context.invalidateFiles([]);
	context.updateConfig(tsPluginConfig);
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

	const { files } = project;
	console.log(`Analyzing ${files.length} file${files.length === 1 ? '' : 's'}...`);
	if (cliConfig.outFile != null) {
		writeFileSync(cliConfig.outFile, '');
	}

	for (const fileName of files) {
		if (
			!processCliFile(project, analyzer, fileName, formatter, cliConfig, stats, timeMap, tracer)
		) {
			break;
		}
	}

	const statsText = formatter.report(stats, cliConfig);
	if (statsText != null) {
		printText(statsText, cliConfig);
	}
	if (cliConfig.debug) {
		printCliDebugTimings(timeMap);
	}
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
