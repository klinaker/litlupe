import type {
	BindingComparisonOptions,
	CompilerType,
	CompilerSymbol,
	CompilerSignature,
	CompilerSignatureInfo,
	LitCompilerOperation,
	SubstitutionResult,
} from './compiler-interface.js';

interface View {
	type: CompilerType;
	bindings: ReadonlyMap<CompilerType, CompilerType>;
}

/** Lazy operands live only in their owning operation. Native leaves retain checker identity. */
export class GenericTypeViews {
	private readonly symbols = new Map<
		CompilerSymbol,
		{ symbol: CompilerSymbol; bindings: View['bindings'] }
	>();
	private readonly signatures = new Map<
		CompilerSignature,
		{ signature: CompilerSignature; bindings: View['bindings'] }
	>();
	private readonly projections = new Map<
		View['bindings'],
		Map<CompilerSymbol | CompilerSignature, CompilerSymbol | CompilerSignature>
	>();
	private readonly views = new Map<CompilerType, View>();
	private readonly interned = new Map<
		ReadonlyMap<CompilerType, CompilerType>,
		Map<CompilerType, CompilerType>
	>();
	private activeOperation: LitCompilerOperation | undefined;

	constructor(operation: LitCompilerOperation) {
		this.activeOperation = operation;
	}

	private get operation(): LitCompilerOperation {
		if (this.activeOperation == null) {
			throw new Error('Compiler operation has ended');
		}
		return this.activeOperation;
	}

	get(type: CompilerType): View | undefined {
		return this.views.get(type);
	}

	clear(): void {
		this.activeOperation = undefined;
		this.symbols.clear();
		this.signatures.clear();
		this.projections.clear();
		this.views.clear();
		this.interned.clear();
	}

	create(type: CompilerType, bindings: ReadonlyMap<CompilerType, CompilerType>): CompilerType {
		const replacement = bindings.get(type);
		if (replacement != null) {
			return replacement;
		}
		if (!bindings.size) {
			return type;
		}
		let cache = this.interned.get(bindings);
		if (cache == null) {
			this.interned.set(bindings, (cache = new Map()));
		}
		let result = cache.get(type);
		if (result == null) {
			const view = this.views.get(type);
			if (view) {
				// A second substitution (e.g. inference after inheritance) must
				// project the previous arguments, keeping the underlying type native.
				const composed = new Map<CompilerType, CompilerType>();
				for (const [parameter, argument] of view.bindings) {
					composed.set(
						parameter,
						this.affected(argument, bindings) ? this.create(argument, bindings) : argument,
					);
				}
				// Only retain additional parameters that occur in the original type.
				for (const [parameter, argument] of bindings) {
					if (
						!composed.has(parameter) &&
						this.affected(view.type, new Map([[parameter, argument]]))
					) {
						composed.set(parameter, argument);
					}
				}
				result = this.create(view.type, composed);
			} else {
				result = Object.freeze({ compilerHandle: 'type' as const });
				this.views.set(result, { type, bindings });
			}
			cache.set(type, result);
		}
		return result;
	}

	symbolView(symbol: CompilerSymbol) {
		return this.symbols.get(symbol);
	}

	projectSymbol(symbol: CompilerSymbol, bindings: View['bindings']): CompilerSymbol {
		let cache = this.projections.get(bindings);
		if (!cache) {
			this.projections.set(bindings, (cache = new Map()));
		}
		let result = cache.get(symbol) as CompilerSymbol | undefined;
		if (!result) {
			result = Object.freeze({ compilerHandle: 'symbol' });
			cache.set(symbol, result);
			this.symbols.set(result, { symbol, bindings });
		}
		return result;
	}

	projectSignature(signature: CompilerSignature, bindings: View['bindings']): CompilerSignature {
		let cache = this.projections.get(bindings);
		if (!cache) {
			this.projections.set(bindings, (cache = new Map()));
		}
		let result = cache.get(signature) as CompilerSignature | undefined;
		if (!result) {
			result = Object.freeze({ compilerHandle: 'signature' });
			cache.set(signature, result);
			this.signatures.set(result, { signature, bindings });
		}
		return result;
	}

	signatureInfo(signature: CompilerSignature): CompilerSignatureInfo | undefined {
		const view = this.signatures.get(signature);
		if (!view) {
			return;
		}
		const info = this.operation.signatureInfo(view.signature);
		return {
			...info,
			parameters: info.parameters.map((symbol) => this.projectSymbol(symbol, view.bindings)),
			returnType: this.create(info.returnType, view.bindings),
		};
	}

	affected(
		type: CompilerType,
		bindings: ReadonlyMap<CompilerType, CompilerType>,
		seen = new Set<CompilerType>(),
	): boolean {
		const op = this.operation;
		if (bindings.has(type)) {
			return true;
		}
		if (seen.has(type)) {
			return false;
		}
		seen.add(type);
		// An unresolved native application cannot prove the absence of a parameter.
		if (op.genericShape(type) === 'unsupported') {
			return true;
		}
		const info = op.typeInfo(type);
		if (info.kind === 'union' || info.kind === 'intersection') {
			return op.constituents(type).some((child) => this.affected(child, bindings, seen));
		}
		if (info.kind !== 'object') {
			return false;
		}
		if (op.typeArguments(type).some((child) => this.affected(child, bindings, seen))) {
			return true;
		}
		// Named nongeneric library/nominal leaves are checker-owned. Anonymous
		// object and callback members are read only along the requested paths.
		if (info.name && !['__type', '__object', '__function'].includes(info.name)) {
			return false;
		}
		for (const signature of op.signatures(type, 'call')) {
			const data = op.signatureInfo(signature);
			if (this.affected(data.returnType, bindings, seen)) {
				return true;
			}
			for (const parameter of data.parameters) {
				const node = op.declarations(parameter)[0];
				if (node && this.affected(op.typeOfSymbol(parameter, node), bindings, seen)) {
					return true;
				}
			}
		}
		return op.properties(type).some((symbol) => {
			const node = op.declarations(symbol)[0];
			return node != null && this.affected(op.typeOfSymbol(symbol, node), bindings, seen);
		});
	}

	substitute(
		type: CompilerType,
		bindings: readonly { parameter: CompilerType; type: CompilerType }[],
	): SubstitutionResult {
		const environment = new Map(bindings.map((binding) => [binding.parameter, binding.type]));
		const seen = new Set<CompilerType>();
		const unsupported = (type: CompilerType): boolean => {
			if (seen.has(type)) {
				return false;
			}
			seen.add(type);
			if (this.operation.genericShape(type) === 'unsupported') {
				return true;
			}
			if (!this.affected(type, environment)) {
				return false;
			}
			if (
				this.operation.constituents(type).some(unsupported) ||
				this.operation.typeArguments(type).some(unsupported)
			) {
				return true;
			}
			if (
				this.operation.typeInfo(type).kind !== 'object' ||
				['array', 'tuple'].includes(this.operation.genericShape(type))
			) {
				return false;
			}
			for (const signature of this.operation.signatures(type, 'call')) {
				const info = this.operation.signatureInfo(signature);
				if (unsupported(info.returnType)) {
					return true;
				}
				for (const parameter of info.parameters) {
					const node = this.operation.declarations(parameter)[0];
					if (node && unsupported(this.operation.typeOfSymbol(parameter, node))) {
						return true;
					}
				}
			}
			for (const symbol of this.operation.properties(type)) {
				const node = this.operation.declarations(symbol)[0];
				if (node && unsupported(this.operation.typeOfSymbol(symbol, node))) {
					return true;
				}
			}
			return false;
		};
		if (unsupported(type)) {
			return {
				status: 'unsupported',
				reason:
					'Native instantiation of a mapped, conditional or indexed-access type is unavailable',
			};
		}
		return {
			status: 'supported',
			type: this.affected(type, environment) ? this.create(type, environment) : type,
		};
	}

	text(type: CompilerType): string | undefined {
		const view = this.get(type);
		if (view == null) {
			return;
		}
		const op = this.operation;
		const text = op.typeText(view.type);
		const replacements = new Map<string, CompilerType>();
		for (const [parameter, value] of view.bindings) {
			const name = op.typeInfo(parameter).name;
			if (name) {
				replacements.set(name, value);
			}
		}
		// Match identifiers once, leaving quoted literals and replacement text untouched.
		return text.replace(
			/"(?:\\.|[^"\\])*"|[$_\p{ID_Start}][$\p{ID_Continue}]*/gu,
			(token, offset) => {
				const value = replacements.get(token);
				if (!value) {
					return token;
				}
				const replacement = op.typeText(value);
				if (text.startsWith('[]', offset + token.length)) {
					const kind = op.typeInfo(value).kind;
					if (kind === 'union' || kind === 'intersection') {
						return `(${replacement})`;
					}
				}
				return replacement;
			},
		);
	}

	compare(
		value: CompilerType,
		target: CompilerType,
		options: BindingComparisonOptions,
		seen = new Map<CompilerType, Set<CompilerType>>(),
	): boolean | undefined {
		const source = this.get(value),
			destination = this.get(target);
		if (!source && !destination) {
			return;
		}
		const op = this.operation;
		const nativeValue = source?.type ?? value,
			nativeTarget = destination?.type ?? target;
		if (
			!this.affected(nativeValue, source?.bindings ?? new Map()) &&
			!this.affected(nativeTarget, destination?.bindings ?? new Map())
		) {
			return op.isAssignableTo(nativeValue, nativeTarget, options);
		}
		if (seen.get(value)?.has(target)) {
			return true;
		}
		if (!seen.has(value)) {
			seen.set(value, new Set());
		}
		seen.get(value)!.add(target);
		const project = (type: CompilerType, view: View | undefined) =>
			view == null ? type : this.create(type, view.bindings);
		const compare = (v: CompilerType, t: CompilerType): boolean =>
			this.compare(v, t, options, seen) ?? op.isAssignableTo(v, t, options);
		const vi = op.typeInfo(nativeValue),
			ti = op.typeInfo(nativeTarget);
		if (vi.kind === 'any' || ti.kind === 'any' || ti.kind === 'unknown' || vi.kind === 'never') {
			return true;
		}
		if (options.javascript && (vi.kind === 'null' || vi.kind === 'undefined')) {
			return true;
		}
		if (vi.kind === 'union') {
			return op.constituents(nativeValue).every((child) => compare(project(child, source), target));
		}
		if (ti.kind === 'union') {
			return op
				.constituents(nativeTarget)
				.some((child) => compare(value, project(child, destination)));
		}
		if (ti.kind === 'intersection') {
			return op
				.constituents(nativeTarget)
				.every((child) => compare(value, project(child, destination)));
		}
		const ts = op.genericShape(nativeTarget),
			vs = op.genericShape(nativeValue);
		if (ts === 'array' || ts === 'tuple') {
			if (vs !== 'array' && vs !== 'tuple') {
				return false;
			}
			if (op.isReadonlyArray?.(nativeValue) && !op.isReadonlyArray(nativeTarget)) {
				return false;
			}
			const ta = op.typeArguments(nativeTarget),
				va = op.typeArguments(nativeValue);
			return ts === 'array'
				? va.every((child) => compare(project(child, source), project(ta[0], destination)))
				: ta.length === va.length &&
						ta.every((child, i) => compare(project(va[i], source), project(child, destination)));
		}
		if (ti.kind !== 'object' || vi.kind !== 'object') {
			return false;
		}
		const signatures = op.signatures(nativeTarget, 'call');
		if (signatures.length) {
			const sources = op.signatures(nativeValue, 'call');
			if (
				!signatures.every((signature) =>
					sources.some((candidate) => {
						const a = op.signatureInfo(signature),
							b = op.signatureInfo(candidate);
						if (b.parameters.length > a.parameters.length) {
							return false;
						}
						for (let i = 0; i < b.parameters.length; i++) {
							const an = op.declarations(a.parameters[i])[0],
								bn = op.declarations(b.parameters[i])[0];
							if (!an || !bn) {
								return false;
							}
							const at = project(op.typeOfSymbol(a.parameters[i], an), destination),
								bt = project(op.typeOfSymbol(b.parameters[i], bn), source);
							if (!compare(at, bt) && !(options.javascript && compare(bt, at))) {
								return false;
							}
						}
						return (
							op.typeInfo(a.returnType).kind === 'void' ||
							compare(project(b.returnType, source), project(a.returnType, destination))
						);
					}),
				)
			) {
				return false;
			}
		}
		for (const property of op.properties(nativeTarget)) {
			const info = op.symbolInfo(property),
				member = op.property(nativeValue, info.name);
			if (!member) {
				if (info.isOptional) {
					continue;
				}
				return false;
			}
			if (!info.isOptional && op.symbolInfo(member).isOptional) {
				return false;
			}
			const a = op.declarations(property)[0],
				b = op.declarations(member)[0];
			if (
				!a ||
				!b ||
				!compare(
					project(op.typeOfSymbol(member, b), source),
					project(op.typeOfSymbol(property, a), destination),
				)
			) {
				return false;
			}
		}
		return true;
	}
}
