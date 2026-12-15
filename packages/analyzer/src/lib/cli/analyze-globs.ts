import fastGlob from 'fast-glob';
import { existsSync, lstatSync } from 'fs';
import { join } from 'path';

const DEFAULT_DIR_GLOB = '**/*.{js,jsx,ts,tsx}';

export async function expandGlobs(globs: string[]) {
	const missing: string[] = [];
	const matches = await Promise.all(
		globs.map((input) => {
			const exists = existsSync(input);
			if (!exists && !fastGlob.isDynamicPattern(input)) {
				missing.push(input);
				return [];
			}
			const directory = exists && lstatSync(input).isDirectory();
			return fastGlob(directory ? join(input, DEFAULT_DIR_GLOB) : input, {
				absolute: true,
				followSymbolicLinks: directory,
			});
		}),
	);
	return { files: matches.flat(), missing };
}
