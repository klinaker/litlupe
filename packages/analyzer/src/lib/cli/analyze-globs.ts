import fastGlob from 'fast-glob';
import { existsSync, lstatSync } from 'fs';
import { join } from 'path';

import type { CompilerFileInfo as SourceFile, LitCompiler } from '../analyze/compiler-interface.js';
import type { CliCompileResult as CompileResult } from '../analyze/typescript6-compiler.js';
import type { LitLupeCliConfig } from './litlupe-cli-config.js';

import { compileCliFiles as compileTypescript } from '../analyze/typescript6-compiler.js';

const IGNORE_GLOBS: string[] = [];
const DEFAULT_DIR_GLOB = '**/*.{js,jsx,ts,tsx}';

export interface AnalyzeGlobsContext {
	didExpandGlobs?(filePaths: string[]): void;
	willAnalyzeFiles?(filePaths: string[]): void;
	analyzeSourceFile?(file: SourceFile, options: { compiler: LitCompiler }): void | boolean;
}

/**
 * Parses and analyses all globs and calls some callbacks while doing it.
 * @param globs
 * @param config
 * @param context
 */
export async function analyzeGlobs(
	globs: string[],
	config: LitLupeCliConfig,
	context: AnalyzeGlobsContext = {},
): Promise<CompileResult> {
	// Expand the globs
	const filePaths = await expandGlobs(globs);

	if (config.debug) {
		console.log(filePaths);
	}

	// Callbacks
	if (context.didExpandGlobs != null) {
		context.didExpandGlobs(filePaths);
	}
	if (context.willAnalyzeFiles != null) {
		context.willAnalyzeFiles(filePaths);
	}

	// Parse all the files with typescript
	const { compiler, files } = compileTypescript(filePaths);

	// Analyze each file
	for (const file of files) {
		// Analyze
		if (context.analyzeSourceFile != null) {
			const result = context.analyzeSourceFile(file, { compiler });
			if (result === false) {
				break;
			}
		}
	}

	return { compiler, files };
}

/**
 * Expands the globs.
 * @param globs
 */
async function expandGlobs(globs: string | string[]): Promise<string[]> {
	globs = Array.isArray(globs) ? globs : [globs];

	return (
		await Promise.all(
			globs.map((g) => {
				try {
					// Test if the glob points to a directory.
					// If so, return the result of a new glob that searches for files in the directory excluding node_modules..
					const dirExists = existsSync(g) && lstatSync(g).isDirectory();
					if (dirExists) {
						return fastGlob([...IGNORE_GLOBS, join(g, DEFAULT_DIR_GLOB)], {
							absolute: true,
							followSymbolicLinks: true,
						});
					}
				} catch {
					// Do nothing
				}

				// Return the result of globbing
				return fastGlob([...IGNORE_GLOBS, g], {
					absolute: true,
					followSymbolicLinks: false,
				});
			}),
		)
	).flat();
}
