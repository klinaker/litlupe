import type { CompilerType, LitCompilerOperation } from './compiler-interface.js';

import { signaturesAssignable } from './compare-signatures.js';

type Compare = (value: CompilerType, target: CompilerType) => boolean;

/** Resolve top, bottom and composite types. Reuse the queried metadata for the remaining operands. */
export function compareConstituents(
	op: LitCompilerOperation,
	value: CompilerType,
	target: CompilerType,
	compare: Compare,
	javascript = false,
) {
	const vi = op.typeInfo(value),
		ti = op.typeInfo(target);
	const source = vi.kind,
		destination = ti.kind;
	if (source === 'never' || destination === 'never') {
		return source === 'never';
	}
	if (source === 'any' || ['any', 'unknown'].includes(destination)) {
		return true;
	}
	if (javascript && ['null', 'undefined'].includes(source)) {
		return true;
	}
	if (source === 'union') {
		return op.constituents(value).every((part) => compare(part, target));
	}
	if (destination === 'union') {
		return op.constituents(target).some((part) => compare(value, part));
	}
	if (destination === 'intersection') {
		return op.constituents(target).every((part) => compare(value, part));
	}
	return { vi, ti };
}

export function compareArrays(
	op: LitCompilerOperation,
	value: CompilerType,
	target: CompilerType,
	compare: Compare,
): boolean {
	const shape = op.genericShape(value);
	if (shape !== 'array' && shape !== 'tuple') {
		return false;
	}
	if (op.isReadonlyArray?.(value) && !op.isReadonlyArray(target)) {
		return false;
	}
	const actual = op.typeArguments(value, 'elements');
	const expected = op.typeArguments(target, 'elements');
	if (op.genericShape(target) === 'array') {
		return actual.every((item) => compare(item, expected[0]));
	}
	return (
		shape === 'tuple' &&
		tupleLengthsFit(op, value, target, actual.length, expected.length) &&
		actual.every((item, i) => compare(item, expected[i]))
	);
}

function tupleLengthsFit(
	op: LitCompilerOperation,
	value: CompilerType,
	target: CompilerType,
	actual: number,
	expected: number,
): boolean {
	const from = op.tupleRestShape?.(value);
	const to = op.tupleRestShape?.(target);
	// A fixed tuple's possible lengths must be a subset of the target's.
	// An optional slot can be absent even when its type includes undefined.
	return from?.fixedLength === actual && to?.fixedLength === expected
		? from.minimum >= to.minimum && actual <= expected
		: actual === expected;
}

/** Projected bindings and relaxed JS share the operation's symbol and signature views. */
export function compareObjects(
	op: LitCompilerOperation,
	value: CompilerType,
	target: CompilerType,
	compare: Compare,
	relaxed: boolean,
): boolean {
	const shape = op.genericShape(target);
	if (shape === 'unsupported' || op.genericShape(value) === 'unsupported') {
		return true;
	}
	if (shape === 'array' || shape === 'tuple') {
		return compareArrays(op, value, target, compare);
	}
	for (const kind of ['call', 'construct'] as const) {
		if (!signaturesAssignable(op, kind, value, target, compare, relaxed)) {
			return false;
		}
	}
	return op.properties(target).every((property) => {
		const info = op.symbolInfo(property);
		const member = op.property(value, info.name);
		if (!member) {
			return info.isOptional;
		}
		if (!info.isOptional && op.symbolInfo(member).isOptional) {
			return false;
		}
		const a = op.declarations(member)[0],
			b = op.declarations(property)[0];
		return !a || !b || compare(op.typeOfSymbol(member, a), op.typeOfSymbol(property, b));
	});
}
