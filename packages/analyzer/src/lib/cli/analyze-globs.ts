import fastGlob from 'fast-glob';
import { existsSync, lstatSync } from 'fs';
import { join } from 'path';

const IGNORE_GLOBS: string[] = [];
const DEFAULT_DIR_GLOB = '**/*.{js,jsx,ts,tsx}';

/**
 * Expands the globs.
 * @param globs
 */
export async function expandGlobs(globs: string | string[]): Promise<string[]> {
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
