import { realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

interface ImportOptions {
	paths?: Record<string, string[]>;
	baseUrl?: string;
	pathsBasePath?: string;
	rootDir?: string;
	outDir?: string;
}

type ReadFile = (name: string) => string | undefined;

interface Package {
	dir: string;
	name?: string;
	exports?: unknown;
	imports?: Record<string, unknown>;
}

function nearestPackage(file: string, readFile: ReadFile): Package | undefined {
	for (let dir = dirname(file); ; dir = dirname(dir)) {
		try {
			const text = readFile(join(dir, 'package.json'));
			if (text != null) {
				return { ...JSON.parse(text), dir };
			}
		} catch {
			// A missing or unreadable manifest cannot supply candidates.
		}
		if (dir === dirname(dir)) {
			return undefined;
		}
	}
}

function* targets(value: unknown): Generator<string> {
	if (typeof value === 'string') {
		yield value;
	} else if (value && typeof value === 'object') {
		for (const nested of Object.values(value)) {
			yield* targets(nested);
		}
	}
}

// Reverse mappings only propose names. The compiler decides which conditions and substitutions apply.
function* mappedNames(dir: string, mappings: Record<string, unknown>, files: string[]) {
	for (const name of Object.keys(mappings)) {
		if (!name.includes('*')) {
			yield name;
			continue;
		}
		for (const target of targets(mappings[name])) {
			const [prefix, ...suffixes] = resolve(dir, target).split('*').map(RegExp.escape);
			if (!suffixes.length) {
				continue;
			}
			// Each star in a package target represents the same subpath.
			const pattern = new RegExp(`^${prefix}(.+)${suffixes.join('\\1')}$`);
			for (const file of files) {
				const match = pattern.exec(file);
				if (match) {
					yield name.replace('*', () => match[1]);
				}
			}
		}
	}
}

function exportMap(value: unknown): Record<string, unknown> {
	if (value && typeof value === 'object' && Object.keys(value).some((key) => key.startsWith('.'))) {
		return value as Record<string, unknown>;
	}
	return { '.': value };
}

function* packageNames(from: string, to: string, files: string[], readFile: ReadFile) {
	const source = nearestPackage(from, readFile);
	const target = nearestPackage(to, readFile);
	if (typeof target?.name === 'string' && target.dir !== source?.dir) {
		for (const name of mappedNames(target.dir, exportMap(target.exports), files)) {
			yield target.name + name.slice(1);
		}
	}
	if (source?.imports) {
		yield* mappedNames(source.dir, source.imports, files);
	}
}

function modulePaths(to: string, options: ImportOptions) {
	const stem = resolve(to).replace(/(?:\.d)?\.[^/.]+$/, '');
	const modulePrefix = to.match(/\.([cm])[tj]s$/i)?.[1];
	const emitted = stem + `.${modulePrefix ?? ''}js`;
	const minimal = stem.replace(/\/index$/, '');
	const files = [minimal, stem, emitted, resolve(to)];
	if (options.rootDir && options.outDir) {
		files.push(resolve(options.outDir, relative(options.rootDir, emitted)));
	}
	return { minimal, stem, emitted, files };
}

function* candidates(
	from: string,
	to: string,
	options: ImportOptions,
	explicit: boolean,
	readFile: ReadFile,
) {
	const { minimal, stem, emitted, files } = modulePaths(to, options);
	yield* packageNames(from, to, files, readFile);
	const dir = options.baseUrl ?? options.pathsBasePath ?? '.';
	yield* mappedNames(dir, options.paths ?? {}, files);

	if (stem.includes('/node_modules/')) {
		for (const path of [minimal, stem, emitted]) {
			yield path.split('/node_modules/').at(-1)!;
		}
		return;
	}
	for (const path of explicit ? [emitted] : [minimal, stem, emitted]) {
		const specifier = relative(dirname(from), path);
		yield specifier.startsWith('../') ? specifier : './' + specifier;
	}
}

function sameFile(file: string, target: string): boolean {
	if (resolve(file) === resolve(target)) {
		return true;
	}
	try {
		return realpathSync(file) === realpathSync(target);
	} catch {
		return false;
	}
}

export function importSpecifier(
	from: string,
	to: string,
	options: ImportOptions,
	explicit: boolean,
	resolveModule: (specifier: string) => string | undefined,
	readFile: ReadFile,
): string | undefined {
	const seen = new Set<string>();
	for (const name of candidates(from, to, options, explicit, readFile)) {
		if (seen.has(name)) {
			continue;
		}
		seen.add(name);
		const file = resolveModule(name);
		if (file && sameFile(file, to)) {
			return name;
		}
	}
	return undefined;
}
