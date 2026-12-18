import type {
	CompilerType,
	CompilerSignature,
	LitCompilerOperation,
} from './compiler-interface.js';

interface SignatureShape {
	fixed: CompilerType[];
	minimum: number;
	rest?: CompilerType;
	result: CompilerType;
}

export function tupleRestShape(
	{ fixedLength, elementFlags }: { fixedLength: number; elementFlags: readonly number[] },
	flags: { Required: number; Rest: number },
) {
	// A middle rest or an uninstantiated variadic tuple cannot be flattened this way.
	if (
		elementFlags.length > fixedLength &&
		(elementFlags.length !== fixedLength + 1 || elementFlags[fixedLength] !== flags.Rest)
	) {
		return undefined;
	}
	return { fixedLength, minimum: elementFlags.filter((flag) => flag === flags.Required).length };
}

function appendRest(op: LitCompilerOperation, type: CompilerType, list: SignatureShape) {
	if (op.genericShape(type) === 'array') {
		list.rest = op.typeArguments(type, 'elements')[0];
		return list.rest != null;
	}
	const tuple = op.tupleRestShape?.(type);
	if (!tuple) {
		return false;
	}
	const elements = op.typeArguments(type, 'elements');
	if (tuple.minimum) {
		list.minimum = list.fixed.length + tuple.minimum;
	}
	list.fixed.push(...elements.slice(0, tuple.fixedLength));
	list.rest = elements[tuple.fixedLength];
	return true;
}

function parameters(
	op: LitCompilerOperation,
	signature: CompilerSignature,
): SignatureShape | 'unsupported' {
	const info = op.signatureInfo(signature);
	// A generic callback needs its own inference.
	if (info.typeParameters.length) {
		return 'unsupported';
	}
	const list: SignatureShape = { fixed: [], minimum: 0, result: info.returnType };
	for (const symbol of info.parameters) {
		const declaration = op.declarations(symbol)[0];
		if (!declaration) {
			return 'unsupported';
		}
		const type = op.typeOfSymbol(symbol, declaration);
		if (op.node(declaration, 'dotDotDotToken')) {
			return appendRest(op, type, list) ? list : 'unsupported';
		}
		list.fixed.push(type);
		if (!op.node(declaration, 'questionToken') && !op.node(declaration, 'initializer')) {
			list.minimum = list.fixed.length;
		}
	}
	return list;
}

type Compare = (value: CompilerType, target: CompilerType) => boolean;

// A caller may pass every declared argument. A handler may ignore trailing ones.
function acceptsInputs(
	actual: SignatureShape,
	expected: SignatureShape,
	accepts: Compare,
): boolean {
	if (!expected.rest && actual.minimum > expected.fixed.length) {
		return false;
	}
	const count = Math.max(actual.fixed.length, expected.fixed.length);
	// Compare the repeating tails once after all fixed positions.
	for (let index = 0; index <= count; index++) {
		const input = expected.fixed[index] ?? expected.rest;
		const accepted = actual.fixed[index] ?? actual.rest;
		if (!input || !accepted) {
			break;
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
	const sources = op.signatures(value, kind).map((signature) => parameters(op, signature));
	return targets.every((signature) => {
		const expected = parameters(op, signature);
		return sources.some((actual) => {
			if (actual === 'unsupported' || expected === 'unsupported') {
				return true;
			}
			if (!acceptsInputs(actual, expected, accepts)) {
				return false;
			}
			return (
				op.typeInfo(expected.result).kind === 'void' || compare(actual.result, expected.result)
			);
		});
	});
}
