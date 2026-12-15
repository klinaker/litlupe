import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { LitCompiler } from '../analyze/compiler-interface.js';
import type { LitLupeConfig } from '../analyze/litlupe-config.js';

import { readTsConfig } from '../../config.js';
import { compileCliFiles, requiredCliCompilerOptions } from '../analyze/typescript6-compiler.js';
import { TypeScript71Project } from '../analyze/typescript71-project.js';

export interface CliProject {
	compiler: LitCompiler;
	files: string[];
	config?: Partial<LitLupeConfig>;
}

function nearestTsConfig() {
	for (let dir = process.cwd(); ; dir = dirname(dir)) {
		const file = join(dir, 'tsconfig.json');
		if (existsSync(file)) {
			return file;
		}
		if (dirname(dir) === dir) {
			return undefined;
		}
	}
}

function openNativeProject(files: string[], base: string | undefined, debug?: boolean) {
	// Inherit compiler options, but let the CLI globs determine root files, including
	// JavaScript and files excluded by the project's own include/exclude patterns.
	try {
		return new TypeScript71Project({
			fileName: join(process.cwd(), `.litlupe-${process.pid}.json`),
			text: JSON.stringify({
				extends: base,
				files,
				include: [],
				compilerOptions: {
					...(!base && {
						experimentalDecorators: true,
						target: 'esnext',
						module: 'esnext',
						lib: ['es2023', 'dom'],
					}),
					...requiredCliCompilerOptions,
				},
			}),
		});
	} catch (error) {
		if (debug) {
			console.log('TypeScript 7.1 unavailable:', error instanceof Error ? error.message : error);
		}
		return undefined;
	}
}

export function withCliProject(
	files: string[],
	debug: boolean | undefined,
	run: (project: CliProject) => boolean,
): boolean {
	const base = nearestTsConfig();
	const project = files.length ? openNativeProject(files, base, debug) : undefined;
	if (!project) {
		if (debug) {
			console.log('Using TypeScript 6');
		}
		return run(compileCliFiles(files, base));
	}
	try {
		if (debug) {
			console.log('Using TypeScript 7.1');
		}
		return run({
			compiler: project.compiler,
			files,
			// TS7 retains only plugin names. Let the TS6 config parser resolve custom
			// fields and extends precedence only for projects using a legacy Lit plugin.
			config: base && project.hasLitLupePlugin ? readTsConfig(base).plugin : undefined,
		});
	} finally {
		project.dispose();
	}
}
