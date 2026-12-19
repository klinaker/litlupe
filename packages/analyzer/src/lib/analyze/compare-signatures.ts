import type {
	CompilerType,
	CompilerSignature,
	LitCompilerOperation,
} from './compiler-interface.js';

interface SignatureShape {
	fixed: CompilerType[];
	minimum: number;
	rest?: CompilerType;
	unionRest?: boolean;
	suffix: readonly CompilerType[];
	result: CompilerType;
}

export function tupleRestShape(
	{ fixedLength, elementFlags }: { fixedLength: number; elementFlags: readonly number[] },
	flags: { Required: number; Rest: number },
) {
	return {
		fixedLength,
		minimum: elementFlags.filter((flag) => flag === flags.Required).length,
		variadic: elementFlags.length > fixedLength && elementFlags[fixedLength] !== flags.Rest,
	};
}

function appendRest(
	op: LitCompilerOperation,
	type: CompilerType,
	list: SignatureShape,
): SignatureShape {
	if (op.genericShape(type) === 'array') {
		return { ...list, rest: op.typeArguments(type, 'elements')[0] };
	}
	const tuple = op.tupleRestShape?.(type);
	if (!tuple) {
		// An unresolved rest does not erase the known prefix or return type.
		return { ...list, rest: op.typeFromSpec({ kind: 'any' }) };
	}
	const elements = op.typeArguments(type, 'elements');
	return {
		...list,
		minimum: tuple.minimum ? list.fixed.length + tuple.minimum : list.minimum,
		fixed: list.fixed.concat(elements.slice(0, tuple.fixedLength)),
		rest: tuple.variadic ? op.typeFromSpec({ kind: 'any' }) : elements[tuple.fixedLength],
		suffix: elements.slice(tuple.fixedLength + 1),
	};
}

function parameters(
	op: LitCompilerOperation,
	signature: CompilerSignature,
	relaxed: boolean,
): SignatureShape[] {
	const info = op.signatureInfo(signature);

	// The callback's own type parameters are still open. Keep their input
	// constraints and the concrete parts of each parameter and result.
	function project(type: CompilerType, input: boolean) {
		if (!info.typeParameters.length) {
			return type;
		}
		const unresolved = op.typeFromSpec({ kind: 'any' });
		const projected = op.substitute(
			type,
			info.typeParameters.map((parameter) => ({
				parameter,
				type: input ? (op.constraint(parameter) ?? unresolved) : unresolved,
			})),
		);
		return projected.status === 'supported' ? projected.type : unresolved;
	}

	const list: SignatureShape = {
		fixed: [],
		minimum: 0,
		suffix: [],
		result: project(info.returnType, false),
	};
	for (const symbol of info.parameters) {
		const declaration = op.declarations(symbol)[0];
		if (!declaration) {
			list.fixed.push(op.typeFromSpec({ kind: 'any' }));
			continue;
		}
		const type = project(op.typeOfSymbol(symbol, declaration), true);
		if (op.node(declaration, 'dotDotDotToken')) {
			const kind = op.typeInfo(type).kind;
			if (kind === 'never' && !relaxed) {
				return [];
			}
			list.unionRest = kind === 'union';
			const choices = list.unionRest ? op.constituents(type) : [type];
			return choices.map((choice) => appendRest(op, choice, list));
		}
		list.fixed.push(type);
		if (!op.node(declaration, 'questionToken') && !op.node(declaration, 'initializer')) {
			list.minimum = list.fixed.length;
		}
	}
	return [list];
}

function parameterAt(list: SignatureShape, index: number, count: number) {
	return list.fixed[index] ?? list.suffix[index - count + list.suffix.length] ?? list.rest;
}

type Compare = (value: CompilerType, target: CompilerType) => boolean;

// TypeScript permits a caller to omit trailing void parameters.
function requiresMore(op: LitCompilerOperation, list: SignatureShape, count: number) {
	for (let i = count; i < list.minimum; i++) {
		if (!list.fixed[i] || op.typeInfo(list.fixed[i]).kind !== 'void') {
			return true;
		}
	}
	return false;
}

// A caller may pass every declared argument. A handler may ignore trailing ones.
function acceptsInputs(
	op: LitCompilerOperation,
	actual: SignatureShape,
	expected: SignatureShape,
	accepts: Compare,
): boolean {
	if (!expected.rest && requiresMore(op, actual, expected.fixed.length)) {
		return false;
	}
	// Align required suffixes at the end and compare a repeating middle once.
	const count = expected.rest
		? Math.max(actual.fixed.length, expected.fixed.length) +
			1 +
			Math.max(actual.suffix.length, expected.suffix.length)
		: expected.fixed.length;
	for (let index = 0; index < count; index++) {
		const input = parameterAt(expected, index, count);
		const accepted = parameterAt(actual, index, count);
		if (!accepted) {
			// A rest union must accept the whole argument list in one alternative.
			return !actual.unionRest || index >= expected.fixed.length;
		}
		if (!accepts(input, accepted)) {
			return false;
		}
	}
	return true;
}

/** Only for signatures the native checker couldn't instantiate or relax. */
export function signaturesAssignable(
	op: LitCompilerOperation,
	kind: 'call' | 'construct',
	value: CompilerType,
	target: CompilerType,
	compare: Compare,
	relaxed = false,
): boolean {
	const targets = op.signatures(target, kind);
	if (!targets.length) {
		return true;
	}
	const accepts: Compare = (input, accepted) =>
		compare(input, accepted) || (relaxed && compare(accepted, input));
	const sources = op
		.signatures(value, kind)
		.flatMap((signature) => parameters(op, signature, relaxed));
	return targets
		.flatMap((signature) => parameters(op, signature, relaxed))
		.every((expected) =>
			sources.some(
				(actual) =>
					acceptsInputs(op, actual, expected, accepts) &&
					(op.typeInfo(expected.result).kind === 'void' || compare(actual.result, expected.result)),
			),
		);
}
