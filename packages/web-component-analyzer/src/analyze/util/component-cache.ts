import type {
	CompilerOperation,
	CompilerType,
	CompilerLocation,
	CompilerTypeSpec,
} from '../compiler-interface.js';
import type { ComponentDeclaration } from '../types/component-declaration.js';

import { specTypeGetter, typeGetter } from './compiler-util.js';

export type TypeRecipe =
	| { location: CompilerLocation; relaxed: boolean }
	| { spec: CompilerTypeSpec };

export type ComponentTypeGetter = ((compiler: CompilerOperation) => CompilerType) & {
	recipe?: TypeRecipe;
};

type Value = string | number | boolean | bigint | null | undefined | { ref: number };

type Entry =
	| { kind: 'object'; values: [string, Value][] }
	| { kind: 'array' | 'set'; values: Value[] }
	| { kind: 'type'; recipe: TypeRecipe }
	| { kind: 'parsed'; value: Value };

/** A graph of plain data; cycles and Sets are represented without retaining model objects or callbacks. */
export interface CachedDeclaration {
	root: Value;
	entries: Entry[];
}

export function cacheDeclaration(declaration: ComponentDeclaration): CachedDeclaration | undefined {
	const entries: Entry[] = [];
	const seen = new Map<object, number>();
	const encode = (value: unknown, key?: string): Value => {
		if (
			value == null ||
			typeof value === 'string' ||
			typeof value === 'number' ||
			typeof value === 'boolean' ||
			typeof value === 'bigint'
		) {
			return value;
		}
		if (typeof value !== 'object' && typeof value !== 'function') {
			throw new Error('Uncacheable metadata');
		}
		if ('compilerHandle' in value) {
			throw new Error('Compiler handles cannot enter component caches');
		}
		const known = seen.get(value);
		if (known != null) {
			return { ref: known };
		}
		const index = entries.length;
		seen.set(value, index);
		entries.push({ kind: 'object', values: [] });
		if (typeof value === 'function') {
			const recipe = (value as ComponentTypeGetter).recipe;
			if (recipe != null) {
				entries[index] = { kind: 'type', recipe };
			} else if (key === 'parsed') {
				entries[index] = { kind: 'parsed', value: encode(value()) };
			} else {
				throw new Error('Custom type getters without a plain recipe are not cached');
			}
		} else if (Array.isArray(value) || value instanceof Set) {
			entries[index] = {
				kind: Array.isArray(value) ? 'array' : 'set',
				values: [...value].map((child) => encode(child)),
			};
		} else {
			entries[index] = {
				kind: 'object',
				values: Object.entries(value).map(([key, child]) => [key, encode(child, key)]),
			};
		}
		return { ref: index };
	};
	try {
		return { root: encode(declaration), entries };
	} catch {
		// A custom flavor can provide an arbitrary getter. Analyze it normally without caching it.
		return undefined;
	}
}

export function restoreDeclaration(cached: CachedDeclaration): ComponentDeclaration {
	const read = (value: Value): unknown =>
		value != null && typeof value === 'object' ? values[value.ref] : value;
	const values: unknown[] = cached.entries.map((entry) => {
		switch (entry.kind) {
			case 'array':
				return [];
			case 'set':
				return new Set();
			case 'object':
				return {};
			case 'parsed':
				return () => read(entry.value);
			case 'type':
				return 'spec' in entry.recipe
					? specTypeGetter(entry.recipe.spec)
					: typeGetter(entry.recipe.location, entry.recipe.relaxed);
		}
	});
	cached.entries.forEach((entry, index) => {
		if (entry.kind === 'array') {
			(values[index] as unknown[]).push(...entry.values.map(read));
		} else if (entry.kind === 'set') {
			for (const value of entry.values) {
				(values[index] as Set<unknown>).add(read(value));
			}
		} else if (entry.kind === 'object') {
			for (const [key, value] of entry.values) {
				Object.defineProperty(values[index], key, {
					value: read(value),
					enumerable: true,
					configurable: true,
					writable: true,
				});
			}
		}
	});
	return read(cached.root) as ComponentDeclaration;
}
