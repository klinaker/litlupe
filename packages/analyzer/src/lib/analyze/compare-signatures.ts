import type {
	CompilerType,
	CompilerSignature,
	LitCompilerOperation,
} from './compiler-interface.js';

type Parameter = CompilerType | 'unsupported';

interface SignatureShape {
	typeParameters: readonly CompilerType[];
	fixed: Parameter[];
	minimum: number;
	rest?: Parameter;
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
	constrained: boolean,
): SignatureShape {
	if (op.genericShape(type) === 'array') {
		return { ...list, rest: op.typeArguments(type, 'elements')[0] };
	}
	const tuple = op.tupleRestShape?.(type);
	if (!tuple) {
		// An unresolved rest does not erase the known prefix or return type.
		return { ...list, rest: 'unsupported' };
	}
	const elements = op.typeArguments(type, 'elements');
	return {
		...list,
		// A generic rest constraint checks supplied arguments without requiring the full tuple.
		minimum: !constrained && tuple.minimum ? list.fixed.length + tuple.minimum : list.minimum,
		fixed: list.fixed.concat(elements.slice(0, tuple.fixedLength)),
		rest: tuple.variadic ? 'unsupported' : elements[tuple.fixedLength],
		suffix: elements.slice(tuple.fixedLength + 1),
	};
}

function restAlternatives(
	op: LitCompilerOperation,
	type: CompilerType,
	list: SignatureShape,
	relaxed: boolean,
) {
	const constraint = list.typeParameters.includes(type) ? op.constraint(type) : undefined;
	const rest = constraint ?? type;
	const kind = op.typeInfo(rest).kind;
	if (kind === 'never' && !relaxed) {
		return [];
	}
	list.unionRest = kind === 'union';
	const choices = list.unionRest ? op.constituents(rest) : [rest];
	return choices.map((choice) => appendRest(op, choice, list, constraint != null));
}

function parameters(
	op: LitCompilerOperation,
	signature: CompilerSignature,
	relaxed: boolean,
): SignatureShape[] {
	const info = op.signatureInfo(signature);

	const list: SignatureShape = {
		typeParameters: info.typeParameters,
		fixed: [],
		minimum: 0,
		suffix: [],
		result: info.returnType,
	};
	for (const symbol of info.parameters) {
		const declaration = op.declarations(symbol)[0];
		if (!declaration) {
			list.fixed.push('unsupported');
			continue;
		}
		const type = op.typeOfSymbol(symbol, declaration);
		if (op.node(declaration, 'dotDotDotToken')) {
			return restAlternatives(op, type, list, relaxed);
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

type InputPair = [input: CompilerType, accepted: CompilerType];

// TypeScript permits a caller to omit trailing void parameters.
function requiresMore(op: LitCompilerOperation, list: SignatureShape, count: number) {
	for (let i = count; i < list.minimum; i++) {
		const type = list.fixed[i];
		if (!type || (type !== 'unsupported' && op.typeInfo(type).kind !== 'void')) {
			return true;
		}
	}
	return false;
}

// A caller may pass every declared argument. A handler may ignore trailing ones.
function pairInputs(
	op: LitCompilerOperation,
	actual: SignatureShape,
	expected: SignatureShape,
): InputPair[] | undefined {
	if (!expected.rest && requiresMore(op, actual, expected.fixed.length)) {
		return;
	}
	const pairs: InputPair[] = [];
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
			return !actual.unionRest || index >= expected.fixed.length ? pairs : undefined;
		}
		if (input !== 'unsupported' && accepted !== 'unsupported') {
			pairs.push([input, accepted]);
		}
	}
	return pairs;
}

// Retain the wider input. TypeScript also combines same-kind literals and
// nullish alternatives. Keep incompatible candidates concrete so the later
// argument check still rejects e.g. a string selection with numeric options.
function commonInput(
	op: LitCompilerOperation,
	previous: CompilerType | undefined,
	input: CompilerType,
	compare: Compare,
) {
	if (!previous || compare(previous, input)) {
		return input;
	}
	if (compare(input, previous)) {
		return previous;
	}
	const values = [previous, input]
		.flatMap((type) => (op.typeInfo(type).kind === 'union' ? op.constituents(type) : [type]))
		.filter((type) => !['null', 'undefined'].includes(op.typeInfo(type).kind));
	const literals = values.map((value) => op.typeInfo(value).literal);
	if (
		values.every((value) => compare(value, previous)) ||
		values.every((value) => compare(value, input)) ||
		literals.every((value) => value != null && typeof value === typeof literals[0])
	) {
		return op.unionTypes([previous, input]);
	}
	return previous;
}

// Only inspect direct occurrences, array elements and immediate object members.
function inputCandidates(
	op: LitCompilerOperation,
	pair: InputPair,
	parameters: readonly CompilerType[],
): InputPair[] {
	const [input, pattern] = pair;
	if (parameters.includes(pattern)) {
		return [pair];
	}
	const shape = op.genericShape(pattern);
	if (shape !== op.genericShape(input)) {
		return [];
	}
	if (shape === 'array') {
		return [[op.typeArguments(input, 'elements')[0], op.typeArguments(pattern, 'elements')[0]]];
	}
	if (shape !== 'object' || !op.references(pattern, parameters)) {
		return [];
	}
	const candidates: InputPair[] = [];
	for (const symbol of op.properties(pattern)) {
		const member = op.property(input, op.symbolInfo(symbol).name);
		if (!member) {
			continue;
		}
		const from = op.declarations(member)[0];
		const to = op.declarations(symbol)[0];
		if (from && to) {
			candidates.push([op.typeOfSymbol(member, from), op.typeOfSymbol(symbol, to)]);
		}
	}
	return candidates;
}

// Collect all candidates before checking any argument. In (v: U, options: U[])
// the array can supply a wider U, regardless of which parameter comes first.
function inferInputs(
	op: LitCompilerOperation,
	parameters: readonly CompilerType[],
	pairs: InputPair[],
	compare: Compare,
) {
	const bindings = new Map<CompilerType, CompilerType>();
	for (const [input, parameter] of pairs.flatMap((pair) => inputCandidates(op, pair, parameters))) {
		if (!parameters.includes(parameter)) {
			continue;
		}
		// In relaxed mode a wider input can still yield the narrower constraint.
		const constraint = op.constraint(parameter);
		const candidate = constraint && !compare(input, constraint) ? constraint : input;
		bindings.set(parameter, commonInput(op, bindings.get(parameter), candidate, compare));
	}
	return bindings;
}

// Neither checker can instantiate an arbitrary signature with projected types.
// Keep substitutions local to this pair of overloads.
function compareSignature(
	op: LitCompilerOperation,
	actual: SignatureShape,
	expected: SignatureShape,
	accepts: Compare,
	compare: Compare,
): boolean {
	const pairs = pairInputs(op, actual, expected);
	if (!pairs) {
		return false;
	}
	const parameters = actual.typeParameters;
	const ignoresResult = op.typeInfo(expected.result).kind === 'void';
	if (!parameters.length) {
		return (
			pairs.every(([input, accepted]) => accepts(input, accepted)) &&
			(ignoresResult || compare(actual.result, expected.result))
		);
	}
	const bindings = inferInputs(op, parameters, pairs, compare);
	// Use a placeholder only for the unresolved part. Even an unknown U
	// cannot make U[] a string or erase the second element of [U, number].
	const substitutions = (input: boolean) =>
		parameters.map((parameter) => ({
			parameter,
			type:
				bindings.get(parameter) ??
				(input ? op.constraint(parameter) : undefined) ??
				op.typeFromSpec({ kind: 'any' }),
		}));
	const inputs = substitutions(true);
	for (const [input, accepted] of pairs) {
		const projected = op.substitute(accepted, inputs);
		if (projected.status === 'supported' && !accepts(input, projected.type)) {
			return false;
		}
	}
	if (ignoresResult) {
		return true;
	}
	const result = op.substitute(actual.result, substitutions(false));
	return result.status === 'unsupported' || compare(result.type, expected.result);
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
			// Only a definite mismatch can rule out an overload.
			sources.some((actual) => compareSignature(op, actual, expected, accepts, compare)),
		);
}
