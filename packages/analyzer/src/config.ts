import type { ValidateFunction } from 'ajv';

import { existsSync, readFileSync, watchFile, unwatchFile } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { LitLupeConfig } from './lib/analyze/litlupe-config.js';

import schema from './config.schema.json' with { type: 'json' };
import { readLitLupeConfigFromCompilerOptions } from './lib/analyze/litlupe-config.js';

export { makeConfig } from './lib/analyze/litlupe-config.js';

export { readLitLupeConfigFromCompilerOptions };

export type ProjectOptions = Partial<LitLupeConfig> & {
	compilerBackend?: 'automatic' | 'typescript6';
};

let validate: ValidateFunction<ProjectOptions & { $schema?: string }> | undefined;

/**
 * Read effective compiler options without expanding project globs. CLI inputs are
 * explicit and the language server's worker owns program discovery. Capture the
 * actual config reads (including package extends) for live reconfiguration.
 */
export function readTsConfig(file: string) {
	const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');
	const files = new Map<string, string | undefined>();
	const host: import('typescript').ParseConfigHost = {
		...ts.sys,
		readDirectory: () => [],
		readFile(path) {
			const text = ts.sys.readFile(path);
			files.set(path, text);
			return text;
		},
		fileExists(path) {
			const exists = ts.sys.fileExists(path);
			// A missing base can be created while the editor is open.
			if (!exists && /\.jsonc?$/i.test(path)) {
				files.set(path, undefined);
			}
			return exists;
		},
	};
	const { config } = ts.readConfigFile(file, host.readFile);
	const options = config
		? ts.parseJsonConfigFileContent(config, host, path.dirname(file), undefined, file).options
		: {};
	return { options, files, plugin: readLitLupeConfigFromCompilerOptions(options) };
}

export function mergeConfig(...layers: (ProjectOptions | undefined)[]): ProjectOptions {
	const merged: ProjectOptions = {};
	for (const layer of layers) {
		if (!layer) {
			continue;
		}
		const rules = layer.rules ? { ...merged.rules, ...layer.rules } : merged.rules;
		for (const [key, value] of Object.entries(layer)) {
			if (value !== undefined) {
				(merged as Record<string, unknown>)[key] = value;
			}
		}
		if (rules !== undefined) {
			merged.rules = rules;
		}
	}
	return merged;
}

// Watch missing candidates too so creating or removing a nearer file changes ownership.
export function configPaths(directory: string, boundary?: string): string[] {
	const paths: string[] = [];
	const stop = boundary == null ? undefined : path.resolve(boundary);
	for (let dir = path.resolve(directory); ; dir = path.dirname(dir)) {
		paths.push(path.join(dir, '.litluperc.json'));
		if (dir === path.dirname(dir) || dir === stop || existsSync(path.join(dir, '.git'))) {
			return paths;
		}
	}
}

export function readConfig(directory: string, boundary?: string): ProjectOptions {
	const file = configPaths(directory, boundary).find((candidate) => existsSync(candidate));
	if (!file) {
		return {};
	}
	try {
		const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
		// Avoid loading and compiling the schema for projects without a shared file.
		if (!validate) {
			const { Ajv } = createRequire(import.meta.url)('ajv') as typeof import('ajv');
			validate = new Ajv({ ownProperties: true }).compile<ProjectOptions & { $schema?: string }>(
				schema,
			);
		}
		if (!validate(value)) {
			const error = validate.errors![0];
			throw new Error(
				[error.instancePath, error.propertyName, error.message, JSON.stringify(error.params)]
					.filter(Boolean)
					.join(' '),
			);
		}
		const { $schema, ...settings } = value;
		const base = path.dirname(file);
		if (settings.cwd) {
			settings.cwd = path.resolve(base, settings.cwd);
		}
		const data = settings.customHtmlData;
		if (data != null) {
			settings.customHtmlData = (Array.isArray(data) ? data : [data]).map((item) =>
				typeof item === 'string' ? path.resolve(base, item) : item,
			);
		}
		return settings;
	} catch (error) {
		throw new Error(file + ': ' + String(error), { cause: error });
	}
}

export function watchConfig(directory: string, refresh: () => void, boundary?: string): () => void {
	const paths = configPaths(directory, boundary);
	for (const file of paths) {
		watchFile(file, { persistent: false, interval: 250 }, refresh);
	}
	return () => {
		for (const file of paths) {
			unwatchFile(file, refresh);
		}
	};
}
