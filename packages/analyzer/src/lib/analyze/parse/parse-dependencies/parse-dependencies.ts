import type { ComponentDefinition } from '@litlupe/web-component-analyzer';

import type { LitLupeContext } from '../../litlupe-context.js';
import type { DirectImportCache } from './visit-dependencies.js';

import { visitIndirectImportsFromSourceFile } from './visit-dependencies.js';

// Values contain only source text and plain specifier locations, never resolved nodes.
const IMPORT_SPECIFIERS = new WeakMap<LitLupeContext, DirectImportCache>();
const INCREMENTAL = new WeakSet<LitLupeContext>();

/** Resolved filenames and traversal metadata are plain data, safe across Snapshots. */
export function invalidateDependencies(
	context: LitLupeContext,
	fileNames: readonly string[] | undefined,
): void {
	if (fileNames == null) {
		INCREMENTAL.delete(context);
	} else {
		INCREMENTAL.add(context);
	}
	const cache = IMPORT_SPECIFIERS.get(context);
	if (fileNames == null) {
		cache?.clear();
	} else {
		const changed = new Set(fileNames);
		for (const fileName of changed) {
			cache?.delete(fileName);
		}
		// Incoming edges also carry facade/depth metadata for their target.
		for (const entry of cache?.values() ?? []) {
			if (entry.imports?.some((file) => changed.has(file.fileName))) {
				entry.imports = undefined;
			}
		}
	}
}

export function parseDependencies(
	fileName: string,
	context: LitLupeContext,
): ComponentDefinition[] {
	const definitions = new Set<ComponentDefinition>();
	for (const imported of parseAllIndirectImports(fileName, context)) {
		for (const definition of context.definitionStore.getDefinitionsInFile({ fileName: imported })) {
			definitions.add(definition);
		}
	}
	return Array.from(definitions);
}

export function parseAllIndirectImports(
	fileName: string,
	context: LitLupeContext,
	{
		maxExternalDepth,
		maxInternalDepth,
	}: { maxExternalDepth?: number; maxInternalDepth?: number } = {},
): Set<string> {
	const files = new Set<string>();
	const file = context.operation.sourceFile(fileName);
	if (file == null) {
		return files;
	}
	let directImportCache = IMPORT_SPECIFIERS.get(context);
	if (directImportCache == null) {
		IMPORT_SPECIFIERS.set(context, (directImportCache = new Map()));
	}
	const cacheResolutions = INCREMENTAL.has(context);
	if (!cacheResolutions) {
		for (const cachedFile of directImportCache.keys()) {
			if (context.operation.sourceFile(cachedFile) == null) {
				directImportCache.delete(cachedFile);
			}
		}
	}
	visitIndirectImportsFromSourceFile(file, {
		directImportCache,
		cacheResolutions,
		operation: context.operation,
		maxExternalDepth: maxExternalDepth ?? context.config.maxNodeModuleImportDepth,
		maxInternalDepth: maxInternalDepth ?? context.config.maxProjectImportDepth,
		emitIndirectImport(fileName) {
			if (files.has(fileName)) {
				return false;
			}
			files.add(fileName);
			return true;
		},
	});
	return files;
}
