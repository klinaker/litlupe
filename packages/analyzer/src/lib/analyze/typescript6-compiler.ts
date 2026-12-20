import type { SimpleType, SimpleTypeKind, SimpleTypeComparisonOptions } from 'ts-simple-type';
import type { CompilerOptions } from 'typescript';
import type tsModule from 'typescript';
import type { Node, Type, TypeReference, Program, TypeChecker } from 'typescript';
import type * as TsServerTypes from 'typescript/lib/tsserverlibrary.js';

import {
	TypeScript6Compiler as WcaTypeScript6Compiler,
	TypeScript6CompilerOperation as WcaTypeScript6CompilerOperation,
} from '@litlupe/web-component-analyzer';
import { createRequire } from 'module';
import { basename, dirname } from 'node:path';
import {
	toSimpleType,
	isAssignableToSimpleTypeKind,
	isAssignableToType,
	isSimpleTypeLiteral,
	isAssignableToPrimitiveType as simplePrimitive,
	typeToString,
	validateType,
} from 'ts-simple-type';

import type {
	LitCompiler,
	LitCompilerOperation,
	CompilerNode,
	CompilerSymbol,
	CompilerSignature,
	CompilerType,
	CompilerPrimitive,
	CompilerTypeInfo,
	BindingComparisonOptions,
} from './compiler-interface.js';
import type * as AnalyzerContextTypes from './litlupe-context.js';

import { tupleRestShape } from './compare-signatures.js';
import { GenericTypeViews } from './generic-type.js';
import { readLitLupeConfigFromCompilerOptions } from './litlupe-config.js';
import { decoratorSettings, usesExplicitImportExtensions } from './util/compiler-options-util.js';
import { importSpecifier } from './util/import-specifier.js';

const primitiveKinds: Record<CompilerPrimitive, SimpleTypeKind> = {
	any: 'ANY',
	unknown: 'UNKNOWN',
	never: 'NEVER',
	string: 'STRING',
	number: 'NUMBER',
	boolean: 'BOOLEAN',
	bigint: 'BIG_INT',
	symbol: 'ES_SYMBOL',
	null: 'NULL',
	undefined: 'UNDEFINED',
	void: 'VOID',
};

const propertyConverterKinds: Record<
	'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
	SimpleTypeKind[]
> = {
	String: ['STRING', 'STRING_LITERAL'],
	Number: ['NUMBER', 'NUMBER_LITERAL'],
	Boolean: ['BOOLEAN', 'BOOLEAN_LITERAL'],
	Array: ['ARRAY', 'TUPLE'],
	Object: ['OBJECT', 'INTERFACE'],
};

/** Default Compiler backend. Does not capture a stale Program between operations. */
export class TypeScript6Compiler
	extends WcaTypeScript6Compiler<TypeScript6CompilerOperation>
	implements LitCompiler
{
	protected override createOperation(program: Program): TypeScript6CompilerOperation {
		return new TypeScript6CompilerOperation(this.ts, program);
	}
}

export class TypeScript6CompilerOperation
	extends WcaTypeScript6CompilerOperation
	implements LitCompilerOperation
{
	private readonly unions = new Map<CompilerType, readonly CompilerType[]>();
	private _genericViews: GenericTypeViews | undefined;

	private get genericViews(): GenericTypeViews {
		this._genericViews ??= new GenericTypeViews(this, this.program.getCompilerOptions());
		return this._genericViews;
	}

	resolveName(
		name: string,
		location: CompilerNode,
		includeGlobals = false,
	): CompilerSymbol | undefined {
		const meaning = this.ts.SymbolFlags.Value | this.ts.SymbolFlags.Alias;
		const symbol = this.checker.resolveName(
			name,
			this.nativeNode(location),
			meaning,
			!includeGlobals,
		);
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	decoratorSettings() {
		return decoratorSettings(this.program.getCompilerOptions(), this.ts.ScriptTarget.ES2022);
	}

	usesVerbatimModuleSyntax(): boolean {
		return this.program.getCompilerOptions().verbatimModuleSyntax === true;
	}

	usesExplicitImportExtensions(): boolean {
		return usesExplicitImportExtensions(this.program.getCompilerOptions(), this.ts);
	}

	importSpecifier(from: string, to: string): string | undefined {
		const program = this.program as Program &
			tsModule.ModuleResolutionHost & {
				getDefaultResolutionModeForFile(file: tsModule.SourceFile): tsModule.ResolutionMode;
			};
		const options = program.getCompilerOptions();
		const mode = program.getDefaultResolutionModeForFile(program.getSourceFile(from)!);
		return importSpecifier(
			from,
			to,
			options,
			this.usesExplicitImportExtensions(),
			(specifier) =>
				this.ts.resolveModuleName(specifier, from, options, program, undefined, undefined, mode)
					.resolvedModule?.resolvedFileName,
			program.readFile,
		);
	}

	substitute(
		type: CompilerType,
		bindings: readonly { parameter: CompilerType; type: CompilerType }[],
	) {
		for (const operand of [
			type,
			...bindings.flatMap((binding) => [binding.parameter, binding.type]),
		]) {
			this.nativeType(operand);
		}
		return this.genericViews.substitute(type, bindings);
	}

	references(type: CompilerType, parameters: readonly CompilerType[]): boolean {
		for (const operand of [type, ...parameters]) {
			this.nativeType(operand);
		}
		return this.genericViews.affected(type, new Map(parameters.map((type) => [type, type])));
	}

	genericShape(type: CompilerType): 'array' | 'tuple' | 'object' | 'unsupported' | 'leaf' {
		const native = this.nativeType(this._genericViews?.get(type)?.type ?? type);
		if (native == null) {
			return this.simple(type).kind === 'ARRAY' ? 'array' : 'leaf';
		}
		if (
			native.flags & (this.ts.TypeFlags.Conditional | this.ts.TypeFlags.IndexedAccess) ||
			(native.flags & this.ts.TypeFlags.Object &&
				(native as tsModule.ObjectType).objectFlags & this.ts.ObjectFlags.Mapped)
		) {
			return 'unsupported';
		}
		return this.checker.isTupleType(native)
			? 'tuple'
			: this.checker.isArrayType(native) || native.getSymbol()?.name === 'ReadonlyArray'
				? 'array'
				: native.flags & this.ts.TypeFlags.Object
					? 'object'
					: 'leaf';
	}

	tupleRestShape(type: CompilerType) {
		const native = this.nativeType(type);
		return native && this.checker.isTupleType(native)
			? tupleRestShape((native as tsModule.TupleTypeReference).target, this.ts.ElementFlags)
			: undefined;
	}

	isReadonlyArray(type: CompilerType): boolean {
		const native = this.nativeType(type);
		return (
			native != null &&
			this.checker.getIndexInfoOfType(native, this.ts.IndexKind.Number)?.isReadonly === true
		);
	}

	override typeInfo(type: CompilerType): CompilerTypeInfo {
		type = this._genericViews?.get(type)?.type ?? type;
		const native = this.nativeType(type);
		if (!native) {
			return super.typeInfo(type);
		}
		const flags: Record<CompilerPrimitive, number> = {
			any: this.ts.TypeFlags.Any,
			unknown: this.ts.TypeFlags.Unknown,
			never: this.ts.TypeFlags.Never,
			string: this.ts.TypeFlags.String,
			number: this.ts.TypeFlags.Number,
			boolean: this.ts.TypeFlags.Boolean,
			bigint: this.ts.TypeFlags.BigInt,
			symbol: this.ts.TypeFlags.ESSymbol,
			null: this.ts.TypeFlags.Null,
			undefined: this.ts.TypeFlags.Undefined,
			void: this.ts.TypeFlags.Void,
		};
		const primitive = (Object.keys(flags) as CompilerPrimitive[]).find(
			(key) => native.flags & flags[key],
		);
		if (primitive) {
			return { kind: primitive };
		}
		if (native.flags & this.ts.TypeFlags.UniqueESSymbol) {
			return { kind: 'symbol', name: native.getSymbol()?.name };
		}
		if (native.isStringLiteral() || native.isNumberLiteral()) {
			return { kind: 'literal', literal: native.value };
		}
		if (native.flags & this.ts.TypeFlags.BooleanLiteral) {
			return { kind: 'literal', literal: this.checker.typeToString(native) === 'true' };
		}
		if (native.isUnionOrIntersection()) {
			return { kind: native.isUnion() ? 'union' : 'intersection' };
		}
		return {
			kind: native.flags & this.ts.TypeFlags.TypeParameter ? 'typeParameter' : 'object',
			name: native.aliasSymbol?.name ?? native.getSymbol()?.name,
		};
	}

	directiveValue(type: CompilerType): CompilerType | undefined {
		const simple = this.simple(type);
		return simple.kind === 'GENERIC_ARGUMENTS' &&
			simple.target.name === 'DirectiveFn' &&
			simple.typeArguments.length
			? (this.typeArguments(type)[0] ?? this.importSimpleType(simple.typeArguments[0]))
			: undefined;
	}

	override constituents(type: CompilerType): readonly CompilerType[] {
		const view = this._genericViews?.get(type);
		return view
			? this.constituents(view.type).map((child) => this.genericViews.create(child, view.bindings))
			: (this.unions.get(type) ?? super.constituents(type));
	}

	override typeArguments(type: CompilerType, mode?: 'elements'): readonly CompilerType[] {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.typeArguments(view.type, mode).map((child) =>
				this.genericViews.create(child, view.bindings),
			);
		}
		if (mode === 'elements') {
			const native = this.nativeType(type);
			if (native) {
				return this.checker
					.getTypeArguments(native as TypeReference)
					.map((child) => this.importType(child));
			}
		}
		return super.typeArguments(type);
	}

	override properties(type: CompilerType): readonly CompilerSymbol[] {
		const view = this._genericViews?.get(type);
		return view
			? this.properties(view.type).map((symbol) =>
					this.genericViews.projectSymbol(symbol, view.bindings),
				)
			: super.properties(type);
	}

	override property(type: CompilerType, name: string): CompilerSymbol | undefined {
		const view = this._genericViews?.get(type);
		if (!view) {
			return super.property(type, name);
		}
		const symbol = this.property(view.type, name);
		return symbol && this.genericViews.projectSymbol(symbol, view.bindings);
	}

	override typeOfSymbol(symbol: CompilerSymbol, location: CompilerNode): CompilerType {
		const view = this._genericViews?.symbolView(symbol);
		return view
			? this.genericViews.create(this.typeOfSymbol(view.symbol, location), view.bindings)
			: super.typeOfSymbol(symbol, location);
	}

	override symbolInfo(symbol: CompilerSymbol) {
		return super.symbolInfo(this._genericViews?.symbolView(symbol)?.symbol ?? symbol);
	}

	override declarations(symbol: CompilerSymbol) {
		return super.declarations(this._genericViews?.symbolView(symbol)?.symbol ?? symbol);
	}

	override signatures(
		type: CompilerType,
		kind: 'call' | 'construct',
	): readonly CompilerSignature[] {
		const view = this._genericViews?.get(type);
		return view
			? this.signatures(view.type, kind).map((signature) =>
					this.genericViews.projectSignature(signature, view.bindings),
				)
			: super.signatures(type, kind);
	}

	override signatureInfo(signature: CompilerSignature) {
		return this._genericViews?.signatureInfo(signature) ?? super.signatureInfo(signature);
	}

	override typeText(
		type: CompilerType,
		format: 'display' | 'expanded' | 'native' = 'display',
	): string {
		const generic = this._genericViews?.text(type);
		if (generic != null) {
			return generic;
		}
		if (format !== 'display') {
			return super.typeText(type, format);
		}
		// SimpleType drops the readonly modifier from tuple diagnostics.
		const native = this.nativeType(type);
		if (native && this.checker.isTupleType(native) && this.isReadonlyArray(type)) {
			return this.checker.typeToString(native);
		}
		return simpleTypeToStringSafe(this.simple(type), this.checker);
	}

	override close(): void {
		this._genericViews?.clear();
		this.unions.clear();
		super.close();
	}

	unionTypes(types: readonly CompilerType[]): CompilerType {
		const result = this.importSimpleType({
			kind: 'UNION',
			types: types.map((type) => this.simple(type)),
		});
		this.unions.set(result, types);
		return result;
	}

	override nativeType(type: CompilerType): Type | undefined {
		const value = this.unwrap<Type | SimpleType>(this._genericViews?.get(type)?.type ?? type);
		return 'flags' in value ? value : getSimpleTypeOriginal(value, this.checker);
	}

	protected override simple(type: CompilerType): SimpleType {
		const value = this.unwrap<Type | SimpleType>(this._genericViews?.get(type)?.type ?? type);
		if (!('flags' in value)) {
			return value;
		}
		const simple = toSimpleType(value, this.checker);
		rememberSimpleTypeOriginal(simple, value, this.checker);
		return simple;
	}

	isAssignableTo(
		value: CompilerType,
		target: CompilerType,
		options: BindingComparisonOptions = {},
	): boolean {
		this.nativeProgram();
		const unionValue = this.unions.get(value),
			unionTarget = this.unions.get(target);
		if (unionValue) {
			return unionValue.every((child) => this.isAssignableTo(child, target, options));
		}
		if (unionTarget) {
			return unionTarget.some((child) => this.isAssignableTo(value, child, options));
		}
		const generic = this._genericViews?.compare(value, target, options);
		if (generic != null) {
			return generic;
		}
		const typeA = this.simple(target),
			typeB = this.simple(value);
		const targetNative = this.nativeType(target),
			valueNative = this.nativeType(value);
		if (!options.javascript && targetNative != null && valueNative != null) {
			const result = this.checker.isTypeAssignableTo(valueNative, targetNative);
			if (result || options.compare == null) {
				return result;
			}
		}
		const compare = options.compare;
		const expanded: SimpleTypeComparisonOptions = {
			...(options.javascript ? { strict: false } : {}),
			...(compare != null
				? {
						isAssignable: (a: SimpleType, b: SimpleType) =>
							compare(this.importSimpleType(a), this.importSimpleType(b)),
					}
				: !options.javascript
					? {
							isAssignable: (a: SimpleType, b: SimpleType) => {
								const na = getSimpleTypeOriginal(a, this.checker),
									nb = getSimpleTypeOriginal(b, this.checker);
								return na != null && nb != null
									? this.checker.isTypeAssignableTo(nb, na)
									: undefined;
							},
						}
					: {}),
		};
		return isAssignableToType(typeA, typeB, this.program, expanded);
	}

	contains(type: CompilerType, kind: CompilerPrimitive): boolean {
		return isAssignableToSimpleTypeKind(this.simple(type), primitiveKinds[kind]);
	}

	matchesPropertyConverter(
		type: CompilerType,
		converter: 'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
		options?: { matchAny?: boolean },
	): boolean {
		return isAssignableToSimpleTypeKind(
			this.simple(type),
			propertyConverterKinds[converter],
			options,
		);
	}

	isPrimitive(type: CompilerType): boolean {
		if (this._genericViews?.get(type)) {
			const kind = this.typeInfo(type).kind;
			if (kind === 'union') {
				return this.constituents(type).every((part) => this.isPrimitive(part));
			}
			if (kind === 'intersection') {
				return this.constituents(type).some((part) => this.isPrimitive(part));
			}
		}
		return isAssignableToPrimitiveType(this.simple(type), this.nativeType(type), this.checker);
	}

	isDirective(type: CompilerType, version?: 1 | 2): boolean {
		const simple = this.simple(type);
		return version === 1
			? isLit1Directive(simple)
			: version === 2
				? isLit2Directive(simple)
				: isLitDirective(simple);
	}

	containsNothing(type: CompilerType): boolean {
		const native = this.nativeType(type);
		if (native != null && !this.mightContainNothing(native)) {
			return false;
		}
		return containsNothingType(this.simple(type));
	}

	private mightContainNothing(type: Type): boolean {
		if (type.isUnion()) {
			return type.types.some((part) => this.mightContainNothing(part));
		}
		return (
			(type.flags &
				(this.ts.TypeFlags.UniqueESSymbol |
					this.ts.TypeFlags.TypeParameter |
					this.ts.TypeFlags.Intersection)) !==
			0
		);
	}

	withoutNothing(type: CompilerType): CompilerType {
		return this.importSimpleType(removeNothingFromType(this.simple(type)));
	}

	withoutUndefined(type: CompilerType): CompilerType {
		return this.importSimpleType(removeUndefinedFromType(this.simple(type)));
	}

	withoutSymbols(type: CompilerType): CompilerType {
		if (this.typeInfo(type).kind !== 'union') {
			return type;
		}
		const parts = this.constituents(type);
		const filtered = parts.filter((part) => this.typeInfo(part).kind !== 'symbol');
		return filtered.length === parts.length ? type : this.unionTypes(filtered);
	}

	isEventListener(type: CompilerType, location: CompilerNode): boolean {
		const parts =
			this.typeInfo(type).kind === 'union'
				? this.constituents(type).filter(
						(part) => !['null', 'undefined'].includes(this.typeInfo(part).kind),
					)
				: undefined;
		if (parts) {
			return parts.length > 0 && parts.every((part) => this.isEventListener(part, location));
		}
		const native = this.nativeType(type);
		return (
			isTypeBindableToEventListener(this.simple(type)) ||
			(native != null && this.nativeEventListener(native, this.nativeNode(location)))
		);
	}

	private nativeEventListener(
		type: Type,
		location: Node,
		allowOptional = true,
		allowListenerObject = true,
	): boolean {
		if (type.flags & this.ts.TypeFlags.TypeParameter) {
			const constraint = this.checker.getBaseConstraintOfType(type);
			return (
				constraint != null &&
				constraint !== type &&
				this.nativeEventListener(constraint, location, allowOptional, allowListenerObject)
			);
		}
		if (type.isUnion()) {
			const listeners = allowOptional
				? type.types.filter(
						(member) =>
							!(
								member.flags &
								(this.ts.TypeFlags.Null |
									this.ts.TypeFlags.Undefined |
									this.ts.TypeFlags.ESSymbolLike)
							),
					)
				: type.types;
			return (
				listeners.length > 0 &&
				listeners.every((member) =>
					this.nativeEventListener(member, location, allowOptional, allowListenerObject),
				)
			);
		}
		if (type.flags & (this.ts.TypeFlags.Any | this.ts.TypeFlags.Unknown)) {
			return true;
		}
		if (this.checker.getSignaturesOfType(type, this.ts.SignatureKind.Call).length > 0) {
			return true;
		}
		if (!allowListenerObject) {
			return false;
		}
		const member = this.checker.getPropertyOfType(type, 'handleEvent');
		return (
			member != null &&
			!(member.flags & this.ts.SymbolFlags.Optional) &&
			this.nativeEventListener(
				this.checker.getTypeOfSymbolAtLocation(member, location),
				location,
				false,
				false,
			)
		);
	}

	literalValues(type: CompilerType): readonly (string | number | boolean | bigint)[] {
		const visit = (type: SimpleType): (string | number | boolean | bigint)[] => {
			if (type.kind === 'ALIAS') {
				return visit(type.target);
			}
			if (type.kind === 'UNION') {
				return type.types.filter(isSimpleTypeLiteral).map((type) => type.value);
			}
			if (type.kind === 'ENUM') {
				return type.types
					.map((member) => member.type)
					.filter(isSimpleTypeLiteral)
					.map((type) => type.value);
			}
			return [];
		};
		return visit(this.simple(type));
	}
}

function isNothingType(type: SimpleType): boolean {
	switch (type.kind) {
		case 'ES_SYMBOL_UNIQUE':
			return type.value.includes('@nothing@');
		case 'ALIAS':
			return isNothingType(type.target);
		default:
			return false;
	}
}

function containsNothingType(type: SimpleType): boolean {
	if (isNothingType(type)) {
		return true;
	}

	switch (type.kind) {
		case 'ALIAS':
			return containsNothingType(type.target);
		case 'UNION':
			return type.types.some(containsNothingType);
		default:
			return false;
	}
}

function removeNothingFromType(type: SimpleType): SimpleType {
	switch (type.kind) {
		case 'ALIAS':
			return {
				...type,
				target: removeNothingFromType(type.target),
			};
		case 'UNION': {
			const types = type.types
				.filter((typePart) => !isNothingType(typePart))
				.map(removeNothingFromType);
			return types.length === 1 ? types[0] : { ...type, types };
		}
		default:
			return type;
	}
}

function isTypeBindableToEventListener(
	type: SimpleType,
	allowOptional = true,
	allowListenerObject = true,
): boolean {
	// Optional handlers may omit the listener, but every concrete alternative must
	// be valid. A nullish-only union does not provide a listener.
	if (type.kind === 'UNION') {
		const listeners = allowOptional
			? type.types.filter((member) => member.kind !== 'NULL' && member.kind !== 'UNDEFINED')
			: type.types;
		return (
			listeners.length > 0 &&
			listeners.every((member) =>
				isTypeBindableToEventListener(member, allowOptional, allowListenerObject),
			)
		);
	}

	// A callable function can be intersected with control methods, as in
	// lodash's DebouncedFunc<T>. The intersection remains callable when any
	// constituent supplies the call signature.
	if (type.kind === 'INTERSECTION') {
		return type.types.some((member) =>
			isTypeBindableToEventListener(member, false, allowListenerObject),
		);
	}

	// A named alias can hide the callable intersection from the structural
	// checks below. Resolve the alias while preserving the existing behavior for
	// non-callable object aliases.
	if (type.kind === 'ALIAS') {
		return isTypeBindableToEventListener(type.target, allowOptional, allowListenerObject);
	}

	if (type.kind === 'GENERIC_ARGUMENTS') {
		return isTypeBindableToEventListener(type.target, allowOptional, allowListenerObject);
	}

	// Return "true" if the type has a call signature
	if ('call' in type && type.call != null) {
		return true;
	}

	// Any and unknown values are intentionally allowed because the analyzer cannot
	// determine whether they are callable. A generic parameter is different: its
	// constraint must provide a call signature before it can be accepted here.
	if (
		type.kind === 'ANY' ||
		type.kind === 'UNKNOWN' ||
		type.kind === 'FUNCTION' ||
		type.kind === 'METHOD'
	) {
		return true;
	}

	return validateType(type, (simpleType) => {
		switch (simpleType.kind) {
			// Functions and methods can hide behind generic parameter or alias resolution.
			case 'FUNCTION':
			case 'METHOD':
				return true;

			case 'ENUM_MEMBER':
				return isTypeBindableToEventListener(simpleType.type, allowOptional, allowListenerObject);

			// Object types with attributes for the setup function of the event listener can be used
			case 'OBJECT':
			case 'INTERFACE': {
				if (!allowListenerObject) {
					return false;
				}
				// The "handleEvent" property must be present
				const handleEventFunctions =
					simpleType.members?.filter(
						(member) => member.name === 'handleEvent' && !member.optional,
					) || [];

				// The "handleEvent" property must be callable
				if (handleEventFunctions.length > 0) {
					return handleEventFunctions.some((member) =>
						isTypeBindableToEventListener(member.type, false, false),
					);
				}
			}
		}

		return undefined;
	});
}

export function defaultCompiler(
	handler: AnalyzerContextTypes.LitLupePluginContextHandler,
): LitCompiler {
	return new TypeScript6Compiler(handler.ts ?? bundledTypeScript(), () => handler.getProgram!());
}

const lazyRequire = createRequire(import.meta.url);

function bundledTypeScript(): typeof tsModule {
	return lazyRequire('typescript');
}

export type { Program, SourceFile, TypeChecker, FormatCodeSettings } from 'typescript';

export type NativeProject = TsServerTypes.server.Project;

function isAssignableToPrimitiveType(
	type: SimpleType,
	originalType?: Type,
	checker?: TypeChecker,
): boolean {
	if (
		originalType != null &&
		checker != null &&
		containsIntersectionType(type) &&
		containsTypeParameter(originalType, checker)
	) {
		const apparentType = checker.getApparentType(originalType);
		if (apparentType !== originalType) {
			return isAssignableToPrimitiveType(toSimpleType(apparentType, checker));
		}
	}

	switch (type.kind) {
		case 'INTERSECTION':
			return type.types.some((childType) => isAssignableToPrimitiveType(childType));

		case 'UNION':
			return type.types.every((childType) => isAssignableToPrimitiveType(childType));

		case 'ALIAS':
		case 'GENERIC_ARGUMENTS':
			return isAssignableToPrimitiveType(type.target);

		default:
			return simplePrimitive(type);
	}
}

function containsIntersectionType(type: SimpleType): boolean {
	switch (type.kind) {
		case 'INTERSECTION':
			return true;

		case 'UNION':
			return type.types.some(containsIntersectionType);

		case 'ALIAS':
		case 'GENERIC_ARGUMENTS':
			return containsIntersectionType(type.target);

		default:
			return false;
	}
}

function containsTypeParameter(
	type: Type,
	checker: TypeChecker,
	visited = new Set<Type>(),
): boolean {
	if (visited.has(type)) {
		return false;
	}
	visited.add(type);

	if ((type as { isTypeParameter(): boolean }).isTypeParameter()) {
		return true;
	}

	if (
		type.aliasTypeArguments?.some((typeArgument) =>
			containsTypeParameter(typeArgument, checker, visited),
		)
	) {
		return true;
	}

	const typeArguments =
		(type as TypeReference).typeArguments || checker.getTypeArguments(type as TypeReference);
	if (
		typeArguments?.some((typeArgument) => containsTypeParameter(typeArgument, checker, visited))
	) {
		return true;
	}

	return ((type as Type & { types?: readonly Type[] }).types || []).some((childType) =>
		containsTypeParameter(childType, checker, visited),
	);
}

const originalTypes = new WeakMap<TypeChecker, WeakMap<SimpleType, Type>>();

/**
 * Keeps the TypeScript type that a SimpleType was derived from available for
 * nested assignability checks. When a generic shape is supplied, only paths
 * that can contain a generic parameter are expanded; this avoids walking the
 * entire DOM type graph for an unrelated callback return type.
 */
function rememberSimpleTypeOriginal(type: SimpleType, original: Type, checker: TypeChecker): void {
	let checkerTypes = originalTypes.get(checker);
	if (checkerTypes == null) {
		checkerTypes = new WeakMap<SimpleType, Type>();
		originalTypes.set(checker, checkerTypes);
	}
	checkerTypes.set(type, original);
}

function getSimpleTypeOriginal(type: SimpleType, checker: TypeChecker): Type | undefined {
	return originalTypes.get(checker)?.get(type);
}

/**
 * Formats a SimpleType without allowing an unsupported lazy branch to abort
 * analysis. The checker type is a useful fallback for types that were
 * successfully associated with their TypeScript original.
 */
function simpleTypeToStringSafe(type: SimpleType, checker: TypeChecker): string {
	try {
		return typeToString(type);
	} catch {
		const original = getSimpleTypeOriginal(type, checker);
		if (original != null) {
			try {
				return checker.typeToString(original);
			} catch {
				// Fall through to the stable placeholder below.
			}
		}
		return 'unknown';
	}
}

function removeUndefinedFromType(type: SimpleType): SimpleType {
	switch (type.kind) {
		case 'ALIAS':
			return {
				...type,
				target: removeUndefinedFromType(type.target),
			};
		case 'UNION':
			return {
				...type,
				types: type.types.filter((t) => !isAssignableToSimpleTypeKind(t, 'UNDEFINED')),
			};
	}

	return type;
}

const partTypeNames: ReadonlySet<string | undefined> = new Set([
	'Part',
	'NodePart',
	'AttributePart',
	'BooleanAttributePart',
	'PropertyPart',
	'EventPart',
]);

/**
 * Checks whether a type is a lit-html 1.x or Lit 2 directive.
 */
function isLitDirective(type: SimpleType): boolean {
	return isLit1Directive(type) || isLit2Directive(type);
}

/**
 * Checks whether a type is a lit-html 1.x directive.
 */
function isLit1Directive(type: SimpleType): boolean {
	switch (type.kind) {
		case 'ALIAS':
			return type.name === 'DirectiveFn' || isLit1Directive(type.target);
		case 'OBJECT':
		case 'INTERFACE':
			return type.call != null && isLit1Directive(type.call);
		case 'FUNCTION': {
			// We expect a directive to be a function with at least one argument that
			// returns void.
			if (
				type.parameters == null ||
				type.parameters.length === 0 ||
				type.returnType == null ||
				type.returnType.kind !== 'VOID'
			) {
				return false;
			}
			// And that one argument must all be lit Part types.
			const firstArg = type.parameters[0].type;
			if (firstArg.kind === 'UNION') {
				return firstArg.types.every((t) => partTypeNames.has(t.name));
			}
			return partTypeNames.has(firstArg.name);
		}
		case 'GENERIC_ARGUMENTS':
			// Test for the built in type from lit-html: Directive<NodePart>
			return (
				(type.target.kind === 'FUNCTION' && type.target.name === 'Directive') ||
				isLit1Directive(type.target)
			);
		default:
			return false;
	}
}

/**
 * Checks whether a type is a Lit 2 directive.
 */
function isLit2Directive(type: SimpleType): boolean {
	switch (type.kind) {
		case 'INTERFACE': {
			return type.name === 'DirectiveResult';
		}
		case 'GENERIC_ARGUMENTS': {
			return isLit2Directive(type.target);
		}
		default:
			return false;
	}
}

/** TS 6 hosting policy stays at the adapter boundary. */
export interface NativeHostHandler {
	ts?: typeof tsModule;
	getProgram?(): Program;
	getProject?(): NativeProject;
}

export function hostCancellationToken(
	handler: NativeHostHandler,
): { isCancellationRequested(): boolean } | undefined {
	return handler.getProject?.().getCancellationToken();
}

export function throwCancellation(handler: NativeHostHandler): never {
	throw new (handler.ts ?? bundledTypeScript()).OperationCanceledException();
}

export const requiredCliCompilerOptions = {
	noEmitOnError: false,
	noEmit: true,
	allowJs: true,
	strictNullChecks: true, // Type checking will remove all "null" and "undefined" from types if "strictNullChecks" is false
	skipLibCheck: true,
};

/**
 * The most general version of compiler options.
 */
function defaultCompilerOptions(): CompilerOptions {
	const { ScriptTarget, ModuleKind } = bundledTypeScript();
	return {
		...requiredCliCompilerOptions,
		experimentalDecorators: true,
		target: ScriptTarget.Latest,
		downlevelIteration: true,
		module: ModuleKind.ESNext,
		//module: ModuleKind.CommonJS,
		esModuleInterop: true,
		allowSyntheticDefaultImports: true,
		allowUnreachableCode: true,
		allowUnusedLabels: true,
		lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
	};
}

/**
 * Returns compiler options to be used
 */
function getCompilerOptions(compilerOptions: CompilerOptions | undefined): CompilerOptions {
	const { ModuleResolutionKind } = bundledTypeScript();

	// If we found existing compiler options, merged "required compiler options" into it.
	if (compilerOptions != null) {
		const options = {
			...compilerOptions,
			...requiredCliCompilerOptions,
		};
		// set module resolution to nodejs if it is classic
		// but if the user has set it to something else, don't override it
		if (!options.moduleResolution || options.moduleResolution === ModuleResolutionKind.Classic) {
			options.moduleResolution = ModuleResolutionKind.NodeNext;
		}
		return options;
	}

	// Return default compiler options if no compiler options were found
	return defaultCompilerOptions();
}

function resolveTsConfig(configFile: string | undefined) {
	if (!configFile) {
		return undefined;
	}
	const { parseJsonConfigFileContent, sys, readConfigFile } = bundledTypeScript();
	const { config } = readConfigFile(configFile, sys.readFile);
	return config ? parseJsonConfigFileContent(config, sys, dirname(configFile)) : undefined;
}

export function resolveCliInputs(files: string[], configFile: string | undefined) {
	const parsed = resolveTsConfig(configFile);
	// Keep ambient declarations in the program without expanding the CLI's diagnostic scope.
	const declarations =
		parsed?.fileNames.filter((file) =>
			file.endsWith('.ts') ? basename(file).includes('.d.') : /\.d\.[cm]ts$/.test(file),
		) ?? [];
	return {
		files,
		// Preserve overload order even when a declaration is also selected explicitly.
		rootNames: [...new Set([...declarations, ...files])],
		options: parsed?.options,
		config: parsed && readLitLupeConfigFromCompilerOptions(parsed.options),
	};
}

export function compileCliFiles(inputs: ReturnType<typeof resolveCliInputs>) {
	const ts = bundledTypeScript();
	const program = ts.createProgram(inputs.rootNames, getCompilerOptions(inputs.options));
	return {
		compiler: new TypeScript6Compiler(ts, () => program),
		config: inputs.config,
		files: inputs.files.filter((file) => program.getSourceFile(file) != null),
	};
}
