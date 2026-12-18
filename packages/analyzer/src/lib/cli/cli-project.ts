import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { LitCompiler } from '../analyze/compiler-interface.js';
import type { LitLupeConfig } from '../analyze/litlupe-config.js';

import {
	compileCliFiles,
	requiredCliCompilerOptions,
	resolveCliInputs,
} from '../analyze/typescript6-compiler.js';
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
	const inputs = resolveCliInputs(files, base);
	const project = files.length ? openNativeProject(inputs.rootNames, base, debug) : undefined;
	if (!project) {
		if (debug) {
			console.log('Using TypeScript 6');
		}
		return run(compileCliFiles(inputs));
	}
	try {
		if (debug) {
			console.log('Using TypeScript 7.1');
		}
		return run({
			compiler: project.compiler,
			files,
			// TS7 retains only plugin names. Read custom fields from the parsed config.
			config: project.hasLitLupePlugin ? inputs.config : undefined,
		});
	} finally {
		project.dispose();
	}
}
