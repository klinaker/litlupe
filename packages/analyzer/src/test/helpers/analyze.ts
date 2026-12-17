import type { CompilerOptions, Program, SourceFile } from 'typescript';

import { ScriptTarget } from 'typescript';

import type { LitIndexEntry } from '../../lib/analyze/document-analyzer/html/lit-html-document-analyzer.js';
import type { LitLupeConfig } from '../../lib/analyze/litlupe-config.js';
import type { LitLupeContext } from '../../lib/analyze/litlupe-context.js';
import type { LitCodeFix } from '../../lib/analyze/types/lit-code-fix.js';
import type { LitDiagnostic } from '../../lib/analyze/types/lit-diagnostic.js';
import type { Range } from '../../lib/analyze/types/range.js';
import type { TestFile } from './compile-files.js';

import { DefaultLitLupeContext } from '../../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../../lib/analyze/litlupe-config.js';
import { LitLupe } from '../../lib/analyze/litlupe.js';
import { compileFiles, normalizeTestFiles } from './compile-files.js';
import { create71Fixture } from './compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule } from './ts-test.js';

/**
 * Prepares both the TypeScript program and the LitLupe
 */
export function prepareAnalyzer(
	inputFiles: TestFile[] | TestFile,
	config: Partial<LitLupeConfig> = {},
	compilerOptions: CompilerOptions = {},
): {
	analyzer: LitLupe;
	program: Program;
	sourceFile: SourceFile;
	context: LitLupeContext;
} {
	const ts = getCurrentTsModule();

	let compiledProgram: Program | undefined;
	const getProgram = (): Program => {
		compiledProgram ??= compileFiles(inputFiles, compilerOptions).program;
		return compiledProgram;
	};

	let sourceFile: SourceFile;
	let fixture: ReturnType<typeof create71Fixture> | undefined;

	if (getCurrentCompilerBackend() === 'typescript71') {
		const { files, entryFile } = normalizeTestFiles(inputFiles);
		const normalizedFiles = files.map(
			(file) =>
				[file.fileName.startsWith('/') ? file.fileName : `/${file.fileName}`, file.text] as const,
		);
		const entryName = entryFile.fileName.startsWith('/')
			? entryFile.fileName
			: `/${entryFile.fileName}`;
		sourceFile = ts.createSourceFile(entryName, entryFile.text, ScriptTarget.ESNext, true);
		const ts71Options: Record<string, unknown> = {
			noLib: false,
			lib: ['esnext', 'dom'],
			allowJs: true,
			module: 'esnext',
			moduleResolution: 'bundler',
			rootDir: compilerOptions.rootDir,
			outDir: compilerOptions.outDir,
			target:
				compilerOptions.target == null
					? 'esnext'
					: ts.ScriptTarget[compilerOptions.target].toLowerCase(),
			experimentalDecorators: compilerOptions.experimentalDecorators ?? true,
			useDefineForClassFields: compilerOptions.useDefineForClassFields,
		};
		if (compilerOptions.module != null) {
			ts71Options.module = ts.ModuleKind[compilerOptions.module].toLowerCase();
			if (compilerOptions.moduleResolution == null) {
				delete ts71Options.moduleResolution;
			}
		}
		if (compilerOptions.moduleResolution != null) {
			const resolution = ts.ModuleResolutionKind[compilerOptions.moduleResolution].toLowerCase();
			ts71Options.moduleResolution = resolution;
			if (
				compilerOptions.module == null &&
				(resolution === 'node16' || resolution === 'nodenext')
			) {
				ts71Options.module = resolution;
			}
		}
		fixture = create71Fixture('', normalizedFiles, ts71Options);
	} else {
		const compiled = compileFiles(inputFiles, compilerOptions);
		compiledProgram = compiled.program;
		sourceFile = compiled.sourceFile;
	}

	const context = new DefaultLitLupeContext({
		compiler:
			fixture == null
				? undefined
				: {
						withOperation(callback) {
							return fixture.compiler.withOperation((operation) => {
								// Match compileFiles' synthetic external-library classification:
								// these fixtures list node_modules files as roots, unlike real Projects.
								const fileInfo = operation.fileInfo.bind(operation);
								operation.fileInfo = (file) => {
									const info = fileInfo(file);
									return { ...info, isExternalLibrary: info.fileName.includes('node_modules') };
								};
								return callback(operation);
							});
						},
					},
		ts,
		getProgram,
	});

	const analyzer = new LitLupe(context);
	context.updateConfig(makeConfig(config));

	return {
		analyzer,
		get program(): Program {
			return getProgram();
		},
		sourceFile,
		context,
	};
}

/**
 * Returns diagnostics in 'virtual' files using the LitLupe
 */
export function getDiagnostics(
	inputFiles: TestFile[] | TestFile,
	config: Partial<LitLupeConfig> = {},
): { diagnostics: LitDiagnostic[]; program: Program; sourceFile: SourceFile } {
	const prepared = prepareAnalyzer(inputFiles, config);

	return {
		diagnostics: prepared.analyzer.getDiagnosticsInFile(prepared.sourceFile.fileName),
		get program(): Program {
			return prepared.program;
		},
		sourceFile: prepared.sourceFile,
	};
}

/**
 * Returns code fixes in 'virtual' files using the LitLupe
 */
export function getCodeFixesAtRange(
	inputFiles: TestFile[] | TestFile,
	range: Range,
	config: Partial<LitLupeConfig> = {},
	compilerOptions: CompilerOptions = {},
): { codeFixes: LitCodeFix[]; program: Program; sourceFile: SourceFile } {
	const prepared = prepareAnalyzer(inputFiles, config, compilerOptions);

	return {
		codeFixes: prepared.analyzer.getCodeFixesAtPositionRange(prepared.sourceFile.fileName, range),
		get program(): Program {
			return prepared.program;
		},
		sourceFile: prepared.sourceFile,
	};
}

export function getIndexEntries(
	inputFiles: TestFile[] | TestFile,
	config: Partial<LitLupeConfig> = {},
): { indexEntries: LitIndexEntry[]; program: Program; sourceFile: SourceFile } {
	const prepared = prepareAnalyzer(inputFiles, config);

	return {
		indexEntries: prepared.analyzer.indexFile(prepared.sourceFile.fileName),
		get program(): Program {
			return prepared.program;
		},
		sourceFile: prepared.sourceFile,
	};
}
