import type {
	CompilerNode,
	CompilerOperation,
	CompilerLocation,
	CompilerTypeSpec,
} from '../compiler-interface.js';
import type { ComponentTypeGetter } from './component-cache.js';

export function forEachChild<T>(
	node: CompilerNode,
	compiler: CompilerOperation,
	visit: (child: CompilerNode) => T | undefined | void,
): T | undefined {
	if (compiler.forEachChild != null) {
		return compiler.forEachChild(node, visit);
	}
	for (const child of compiler.children(node)) {
		const result = visit(child);
		if (result) {
			return result;
		}
	}
	return undefined;
}

/** Re-find a declaration in the current Snapshot; never retain its handle. */
export function resolveLocation(
	location: CompilerLocation | undefined,
	compiler: CompilerOperation,
): CompilerNode | undefined {
	return location == null ? undefined : compiler.nodeAt(location);
}

/** Shared traversal for adapters; memoization belongs to the operation, never WCA caches. */
export function findNodeAtLocation(
	location: CompilerLocation,
	compiler: CompilerOperation,
): CompilerNode | undefined {
	if (location == null) {
		return undefined;
	}
	const file = compiler.sourceFile(location.fileName);
	if (file == null) {
		return undefined;
	}
	const visit = (node: CompilerNode): CompilerNode | undefined => {
		const matches = compiler.start(node) === location.start && compiler.end(node) === location.end;
		if (matches && !compiler.is(node, 'SourceFile')) {
			return node;
		}
		for (const child of [...compiler.nodes(node, 'jsDoc'), ...compiler.children(node)]) {
			if (compiler.fullStart(child) <= location.start && compiler.end(child) >= location.end) {
				const result = visit(child);
				if (result != null) {
					return result;
				}
			}
		}
		return matches ? node : undefined;
	};
	return visit(file);
}

export function typeGetter(location: CompilerLocation, relaxed = false): ComponentTypeGetter {
	const getter: ComponentTypeGetter = (compiler) => {
		const node = resolveLocation(location, compiler);
		return node == null
			? compiler.typeFromSpec({ kind: 'any' })
			: compiler.typeAt(node, { relaxed });
	};
	getter.recipe = { location, relaxed };
	return getter;
}

export function specTypeGetter(spec: CompilerTypeSpec): ComponentTypeGetter {
	const getter: ComponentTypeGetter = (compiler) => compiler.typeFromSpec(spec);
	getter.recipe = { spec };
	return getter;
}
