import type {
	CompilerOperation,
	CompilerSymbol,
	CompilerPrimitive,
	CompilerType,
	CompilerNode,
} from '@litlupe/web-component-analyzer';

export type {
	CompilerNode,
	CompilerType,
	CompilerSymbol,
	CompilerSignature,
	CompilerLocation,
	CompilerNodeField,
	CompilerNodeListField,
	CompilerNodeValueField,
	CompilerPrimitive,
	CompilerTypeSpec,
	CompilerTypeInfo,
	CompilerFileInfo,
	CompilerSymbolInfo,
	CompilerSignatureInfo,
	CompilerOperation,
} from '@litlupe/web-component-analyzer';

export interface BindingComparisonOptions {
	/** Preserve the existing relaxed JavaScript binding comparison. */
	javascript?: boolean;
	/** Lit coercion/security policy can extend a rejected native comparison. Target first. */
	compare?(target: CompilerType, value: CompilerType): boolean | undefined;
}

export type SubstitutionResult =
	| { status: 'supported'; type: CompilerType }
	| { status: 'unsupported'; reason: string };

export interface LitCompilerOperation extends CompilerOperation {
	/** Enumerate Project paths without fetching or decoding their syntax trees. */
	sourceFileNames?(): readonly string[];
	/** Whether inline type specifiers leave a runtime import or re-export. */
	usesVerbatimModuleSyntax?(): boolean;
	/** Whether relative ESM imports require explicit JS file extensions (e.g. Node16/NodeNext). */
	usesExplicitImportExtensions?(): boolean;
	/** A specifier verified to resolve to the requested file from the importer. */
	importSpecifier?(from: string, to: string): string | undefined;
	resolveName?(
		name: string,
		location: CompilerNode,
		includeGlobals?: boolean,
	): CompilerSymbol | undefined;
	decoratorSettings?(): { experimentalDecorators: boolean; useDefineForClassFields: boolean };
	references(type: CompilerType, parameters: readonly CompilerType[]): boolean;
	directiveValue(type: CompilerType): CompilerType | undefined;
	genericShape(type: CompilerType): 'array' | 'tuple' | 'object' | 'unsupported' | 'leaf';
	/** Arrays and tuples can have alias arguments unrelated to their actual elements. */
	typeArguments(type: CompilerType, mode?: 'elements'): readonly CompilerType[];
	/** Fixed prefix and minimum arity, including required elements after a rest. */
	tupleRestShape?(
		type: CompilerType,
	): { fixedLength: number; minimum: number; variadic?: boolean } | undefined;
	/** Readonly arrays and tuples cannot flow into mutable binding targets. */
	isReadonlyArray?(type: CompilerType): boolean;
	substitute(
		type: CompilerType,
		bindings: readonly { parameter: CompilerType; type: CompilerType }[],
	): SubstitutionResult;
	unionTypes(types: readonly CompilerType[]): CompilerType;
	isAssignableTo(
		value: CompilerType,
		target: CompilerType,
		options?: BindingComparisonOptions,
	): boolean;
	/** Existing SimpleType kind containment semantics, including union and alias traversal. */
	contains(type: CompilerType, kind: CompilerPrimitive): boolean;
	matchesPropertyConverter(
		type: CompilerType,
		converter: 'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
		options?: { matchAny?: boolean },
	): boolean;
	isPrimitive(type: CompilerType): boolean;
	isDirective(type: CompilerType, version?: 1 | 2): boolean;
	containsNothing(type: CompilerType): boolean;
	/** A standalone symbol is retained, just as in today's binding extractor. */
	withoutSymbols(type: CompilerType): CompilerType;
	withoutNothing(type: CompilerType): CompilerType;
	withoutUndefined(type: CompilerType): CompilerType;
	isEventListener(type: CompilerType, location: CompilerNode): boolean;
	literalValues(type: CompilerType): readonly (string | number | boolean | bigint)[];
}

export interface LitCompiler {
	/**
	 * Capture exactly one Program/Snapshot. All handles expire in finally, even on cancellation.
	 * Return plain data only; hosts update Overlays before entering this callback.
	 */
	withOperation<T>(callback: (operation: LitCompilerOperation) => T): T;
}
