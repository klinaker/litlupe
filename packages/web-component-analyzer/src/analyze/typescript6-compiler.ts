import type { SimpleType, SimpleTypeKind, SimpleTypeEnumMember } from 'ts-simple-type';
import type tsModule from 'typescript';
import type {
	Node,
	Type,
	TypeReference,
	Symbol as TsSymbol,
	Signature,
	Program,
	TypeChecker,
} from 'typescript';

import { existsSync, readFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import {
	getTypescriptModule,
	setTypescriptModule,
	toSimpleType,
	typeToString,
	isSimpleTypeLiteral,
} from 'ts-simple-type';

import type { VirtualSourceFile, IVirtualSourceFile } from './analyze-text.js';
import type {
	CompilerOperation,
	CompilerLocation,
	CompilerNode,
	CompilerType,
	CompilerSymbol,
	CompilerSignature,
	CompilerNodeField,
	CompilerNodeListField,
	CompilerNodeValueField,
	CompilerPrimitive,
	CompilerTypeSpec,
	CompilerTypeInfo,
	CompilerSignatureInfo,
} from './compiler-interface.js';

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

interface NativeCompilerHandle {
	readonly owner: object;
	readonly value: object;
}

/** Default Compiler backend. Does not capture a stale Program between operations. */
export class TypeScript6Compiler<
	TOperation extends TypeScript6CompilerOperation = TypeScript6CompilerOperation,
> {
	constructor(
		protected readonly ts: typeof tsModule,
		private readonly getProgram: () => Program,
	) {}

	protected createOperation(program: Program): TOperation {
		return new TypeScript6CompilerOperation(this.ts, program) as TOperation;
	}

	withOperation<T>(callback: (operation: TOperation) => T): T {
		const operation = this.createOperation(this.getProgram());
		const previous = getTypescriptModule();
		setTypescriptModule(this.ts);
		try {
			const result = callback(operation);
			if (result != null && typeof (result as { then?: unknown }).then === 'function') {
				throw new Error('Compiler operations must be synchronous');
			}
			return result;
		} finally {
			operation.close();
			setTypescriptModule(previous);
		}
	}
}

/** TS 6 bridges are intentionally absent from the backend-neutral contract. */
export class TypeScript6CompilerOperation implements CompilerOperation {
	private active = true;
	private readonly resolvedLocations = new Map<string, CompilerNode | undefined>();
	private readonly owner = {};
	private interned = new WeakMap<object, object>();
	private capturedProgram: Program | undefined;
	private capturedChecker: TypeChecker | undefined;

	protected get program(): Program {
		if (this.capturedProgram == null) {
			throw new Error('Compiler operation has ended');
		}
		return this.capturedProgram;
	}

	protected get checker(): TypeChecker {
		if (this.capturedChecker == null) {
			throw new Error('Compiler operation has ended');
		}
		return this.capturedChecker;
	}

	constructor(
		protected readonly ts: typeof tsModule,
		program: Program,
	) {
		this.capturedProgram = program;
		this.capturedChecker = program.getTypeChecker();
	}

	close(): void {
		this.active = false;
		this.capturedProgram = undefined;
		this.capturedChecker = undefined;
		this.resolvedLocations.clear();
		this.interned = new WeakMap();
	}

	protected check(): void {
		if (!this.active) {
			throw new Error('Compiler operation has ended');
		}
	}

	protected wrap<T extends { compilerHandle: string }>(
		value: object,
		compilerHandle: T['compilerHandle'],
	): T {
		this.check();
		let handle = this.interned.get(value);
		if (handle == null) {
			handle = { compilerHandle, owner: this.owner, value };
			this.interned.set(value, handle);
		}
		return handle as T;
	}

	protected unwrap<T>(handle: object): T {
		this.check();
		const native = handle as NativeCompilerHandle;
		if (native.owner !== this.owner) {
			throw new Error('Compiler handle belongs to another operation');
		}
		return native.value as T;
	}

	importNode(node: Node): CompilerNode {
		return this.wrap(node, 'node');
	}

	importType(type: Type): CompilerType {
		return this.wrap(type, 'type');
	}

	importSimpleType(type: SimpleType): CompilerType {
		return this.wrap(type, 'type');
	}

	nativeProgram(): Program {
		this.check();
		return this.program;
	}

	nativeChecker(): tsModule.TypeChecker {
		this.check();
		return this.checker;
	}

	nativeNode(node: CompilerNode): Node {
		return this.unwrap(node);
	}

	nativeType(type: CompilerType): Type | undefined {
		const value = this.unwrap<Type | SimpleType>(type);
		return 'flags' in value ? value : undefined;
	}

	nativeSimpleType(type: CompilerType): SimpleType {
		return this.simple(type);
	}

	protected simple(type: CompilerType): SimpleType {
		const value = this.unwrap<Type | SimpleType>(type);
		if (!('flags' in value)) {
			return value;
		}
		return this.withTypescriptModule(() => toSimpleType(value, this.checker));
	}

	withTypescriptModule<T>(callback: () => T): T {
		const previous = getTypescriptModule();
		setTypescriptModule(this.ts);
		try {
			return callback();
		} finally {
			setTypescriptModule(previous);
		}
	}

	protected requiredNative(type: CompilerType): Type {
		const native = this.nativeType(type);
		if (native == null) {
			throw new Error('This operation requires a compiler-backed type');
		}
		return native;
	}

	nodeAt(location: CompilerLocation): CompilerNode | undefined {
		this.check();
		const key = JSON.stringify(location);
		if (!this.resolvedLocations.has(key)) {
			const file = this.program.getSourceFile(location.fileName);
			// Do not intern every sibling just to discard it after a range check.
			const visit = (node: Node): Node | undefined => {
				if (node.pos > location.start || node.end < location.end) {
					return undefined;
				}
				const matches = node.end === location.end && node.getStart(file) === location.start;
				if (matches && !this.ts.isSourceFile(node)) {
					return node;
				}
				const jsDoc = (node as Node & { jsDoc?: readonly Node[] }).jsDoc;
				const result = jsDoc?.map(visit).find((node) => node != null) ?? node.forEachChild(visit);
				return result ?? (matches ? node : undefined);
			};
			const node = file == null ? undefined : visit(file);
			this.resolvedLocations.set(key, node == null ? undefined : this.importNode(node));
		}
		return this.resolvedLocations.get(key);
	}

	sourceFiles(): readonly CompilerNode[] {
		this.check();
		return this.program.getSourceFiles().map((node) => this.importNode(node));
	}

	sourceFile(fileName: string): CompilerNode | undefined {
		this.check();
		const file = this.program.getSourceFile(fileName);
		return file == null ? undefined : this.importNode(file);
	}

	fileInfo(file: CompilerNode) {
		const source = this.nativeNode(file).getSourceFile();
		return {
			fileName: source.fileName,
			text: source.text,
			isDeclarationFile: source.isDeclarationFile,
			isDefaultLibrary: this.program.isSourceFileDefaultLibrary(source),
			isExternalLibrary: this.program.isSourceFileFromExternalLibrary(source),
		};
	}

	resolveModule(specifier: CompilerNode): CompilerNode | undefined {
		const node = this.nativeNode(specifier);
		if (!this.ts.isStringLiteralLike(node)) {
			return undefined;
		}
		const file = node.getSourceFile();
		const program = this.program as Program & {
			getResolvedModuleFromModuleSpecifier?(
				node: Node,
				file: tsModule.SourceFile,
			): tsModule.ResolvedModuleWithFailedLookupLocations | undefined;
			getModuleResolutionCache?(): tsModule.ModuleResolutionCache;
		};
		const mode = program.getModeForUsageLocation(file, node);
		const cache = program.getModuleResolutionCache?.();
		const result =
			program.getResolvedModuleFromModuleSpecifier?.(node, file) ??
			(cache == null
				? undefined
				: this.ts.resolveModuleNameFromCache(node.text, file.fileName, cache, mode)) ??
			this.ts.resolveModuleName(
				node.text,
				file.fileName,
				program.getCompilerOptions(),
				this.ts.createCompilerHost(program.getCompilerOptions()),
				cache,
				undefined,
				mode,
			);

		const resolvedFileName = result?.resolvedModule?.resolvedFileName;
		if (resolvedFileName == null) {
			return undefined;
		}
		const sourceFile = findSourceFileInProgram(this.ts, this.program, resolvedFileName);
		return sourceFile == null ? undefined : this.importNode(sourceFile);
	}

	kind(node: CompilerNode): string {
		const kind = this.nativeNode(node).kind;
		// Prefer concrete names to enum aliases such as FirstStatement/LastToken.
		return (
			Object.keys(this.ts.SyntaxKind).find(
				(key) =>
					!/^(First|Last|Count)/.test(key) &&
					this.ts.SyntaxKind[key as keyof typeof this.ts.SyntaxKind] === kind,
			) ?? 'Unknown'
		);
	}

	is(node: CompilerNode, kind: string): boolean {
		const native = this.nativeNode(node);
		const syntaxKind = this.ts.SyntaxKind[kind as keyof typeof this.ts.SyntaxKind];
		if (typeof syntaxKind === 'number') {
			return syntaxKind === native.kind;
		}
		const guard = (this.ts as unknown as Record<string, unknown>)[`is${kind}`];
		if (typeof guard === 'function') {
			return (guard as (node: Node) => boolean)(native);
		}
		return false;
	}

	location(node: CompilerNode) {
		const native = this.nativeNode(node);
		return {
			fileName: native.getSourceFile().fileName,
			start: native.getStart(),
			end: native.getEnd(),
		};
	}

	start(node: CompilerNode, includeJsDoc = false): number {
		return this.nativeNode(node).getStart(undefined, includeJsDoc);
	}

	fullStart(node: CompilerNode): number {
		return this.nativeNode(node).getFullStart();
	}

	end(node: CompilerNode): number {
		return this.nativeNode(node).getEnd();
	}

	text(node: CompilerNode): string {
		return this.nativeNode(node).getText();
	}

	parent(node: CompilerNode): CompilerNode | undefined {
		const parent = this.nativeNode(node).parent;
		return parent == null ? undefined : this.importNode(parent);
	}

	file(node: CompilerNode): CompilerNode {
		return this.importNode(this.nativeNode(node).getSourceFile());
	}

	children(node: CompilerNode): readonly CompilerNode[] {
		const result: CompilerNode[] = [];
		this.nativeNode(node).forEachChild((child) => {
			result.push(this.importNode(child));
		});
		return result;
	}

	forEachChild<T>(
		node: CompilerNode,
		visit: (child: CompilerNode) => T | undefined | void,
	): T | undefined {
		return this.nativeNode(node).forEachChild(
			(child) => visit(this.importNode(child)) || undefined,
		);
	}

	visitNodes(
		node: CompilerNode,
		kinds: readonly string[],
		visit: (node: CompilerNode) => boolean,
	): void {
		const syntaxKinds = new Set(
			kinds.map((kind) => this.ts.SyntaxKind[kind as keyof typeof this.ts.SyntaxKind]),
		);
		const walk = (node: Node): void => {
			if (syntaxKinds.has(node.kind) && visit(this.importNode(node))) {
				return;
			}
			node.forEachChild(walk);
		};
		walk(this.nativeNode(node));
	}

	private field(node: CompilerNode, field: string): unknown {
		return (this.nativeNode(node) as unknown as Record<string, unknown>)[field];
	}

	node(node: CompilerNode, field: CompilerNodeField): CompilerNode | undefined {
		const value = this.field(node, field) as Node | undefined;
		return value == null || typeof value !== 'object' || !('kind' in value)
			? undefined
			: this.importNode(value);
	}

	nodes(node: CompilerNode, field: CompilerNodeListField): readonly CompilerNode[] {
		return ((this.field(node, field) as readonly Node[] | undefined) ?? []).map((value) =>
			this.importNode(value),
		);
	}

	value(node: CompilerNode, field: CompilerNodeValueField): string | number | boolean | undefined {
		const value = this.field(node, field);
		if (field === 'operator' || field === 'token') {
			return typeof value === 'number' ? this.ts.SyntaxKind[value] : undefined;
		}
		return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
			? value
			: undefined;
	}

	decorators(node: CompilerNode): readonly CompilerNode[] {
		const native = this.nativeNode(node);
		return (this.ts.canHaveDecorators(native) ? (this.ts.getDecorators(native) ?? []) : []).map(
			(decorator) => this.importNode(decorator),
		);
	}

	modifiers(node: CompilerNode): readonly string[] {
		const flags = this.ts.getCombinedModifierFlags(this.nativeNode(node) as tsModule.Declaration);
		return ['Private', 'Protected', 'Public', 'Readonly', 'Static', 'Export', 'Default'].filter(
			(name) => (flags & this.ts.ModifierFlags[name as keyof typeof this.ts.ModifierFlags]) !== 0,
		);
	}

	jsDocTags(node: CompilerNode): readonly CompilerNode[] {
		return this.ts.getJSDocTags(this.nativeNode(node)).map((tag) => this.importNode(tag));
	}

	leadingComments(text: string, position: number) {
		this.check();
		return (this.ts.getLeadingCommentRanges(text, position) ?? []).map((range) => ({
			start: range.pos,
			end: range.end,
		}));
	}

	typeAt(node: CompilerNode, options?: { relaxed?: boolean }): CompilerType {
		const type = this.importType(this.checker.getTypeAtLocation(this.nativeNode(node)));
		return options?.relaxed
			? this.withTypescriptModule(() => this.importSimpleType(relaxType(this.simple(type))))
			: type;
	}

	typeFromTypeNode(node: CompilerNode): CompilerType {
		return this.importType(
			this.checker.getTypeFromTypeNode(this.nativeNode(node) as tsModule.TypeNode),
		);
	}

	typeFromSpec(spec: CompilerTypeSpec): CompilerType {
		this.check();
		return this.withTypescriptModule(() => this.importSimpleType(this.simpleFromSpec(spec)));
	}

	typeInfo(type: CompilerType): CompilerTypeInfo {
		const simple = this.simple(type);
		const primitive = (Object.keys(primitiveKinds) as CompilerPrimitive[]).find(
			(key) => primitiveKinds[key] === simple.kind,
		);
		return {
			kind:
				primitive ??
				(isSimpleTypeLiteral(simple)
					? 'literal'
					: simple.kind === 'UNION'
						? 'union'
						: simple.kind === 'INTERSECTION'
							? 'intersection'
							: simple.kind === 'GENERIC_PARAMETER'
								? 'typeParameter'
								: 'object'),
			name: simple.name,
			...(isSimpleTypeLiteral(simple) ? { literal: simple.value } : {}),
		};
	}

	typeText(type: CompilerType, format: 'display' | 'expanded' | 'native' = 'display'): string {
		const native = format === 'display' ? undefined : this.nativeType(type);
		return native == null
			? this.withTypescriptModule(() => typeToString(this.simple(type)))
			: this.checker.typeToString(
					native,
					undefined,
					format === 'expanded' ? this.ts.TypeFormatFlags.InTypeAlias : undefined,
				);
	}

	constituents(type: CompilerType): readonly CompilerType[] {
		const native = this.nativeType(type);
		if (native?.isUnionOrIntersection()) {
			return native.types.map((type) => this.importType(type));
		}
		const simple = this.simple(type);
		return simple.kind === 'UNION' || simple.kind === 'INTERSECTION'
			? simple.types.map((type) => this.importSimpleType(type))
			: [];
	}

	typeArguments(type: CompilerType): readonly CompilerType[] {
		const native = this.requiredNative(type);
		return (
			native.aliasTypeArguments ??
			(native.flags & this.ts.TypeFlags.Object &&
			(native as TypeReference).objectFlags & this.ts.ObjectFlags.Reference
				? this.checker.getTypeArguments(native as TypeReference)
				: [])
		).map((type) => this.importType(type));
	}

	constraint(type: CompilerType): CompilerType | undefined {
		const constraint = this.checker.getBaseConstraintOfType(this.requiredNative(type));
		return constraint == null ? undefined : this.importType(constraint);
	}

	nonNullable(type: CompilerType): CompilerType {
		return this.importType(this.checker.getNonNullableType(this.requiredNative(type)));
	}

	properties(type: CompilerType): readonly CompilerSymbol[] {
		return this.checker
			.getPropertiesOfType(this.requiredNative(type))
			.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol'));
	}

	property(type: CompilerType, name: string): CompilerSymbol | undefined {
		const symbol = this.checker.getPropertyOfType(this.requiredNative(type), name);
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	symbolAt(node: CompilerNode): CompilerSymbol | undefined {
		const symbol = this.checker.getSymbolAtLocation(this.nativeNode(node));
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	symbolInfo(symbol: CompilerSymbol) {
		const native = this.unwrap<TsSymbol>(symbol);
		return {
			name: native.name,
			isAlias: (native.flags & this.ts.SymbolFlags.Alias) !== 0,
			isOptional: (native.flags & this.ts.SymbolFlags.Optional) !== 0,
		};
	}

	aliasedSymbol(symbol: CompilerSymbol): CompilerSymbol {
		return this.wrap(this.checker.getAliasedSymbol(this.unwrap(symbol)), 'symbol');
	}

	declarations(symbol: CompilerSymbol): readonly CompilerNode[] {
		const native = this.unwrap<TsSymbol>(symbol);
		const declarations = native.declarations ?? [];
		return (
			native.valueDeclaration == null
				? declarations
				: [
						native.valueDeclaration,
						...declarations.filter((node) => node !== native.valueDeclaration),
					]
		).map((node) => this.importNode(node));
	}

	exports(symbol: CompilerSymbol): readonly CompilerSymbol[] {
		return this.checker
			.getExportsOfModule(this.unwrap(symbol))
			.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol'));
	}

	typeOfSymbol(symbol: CompilerSymbol, location: CompilerNode): CompilerType {
		return this.importType(
			this.checker.getTypeOfSymbolAtLocation(this.unwrap(symbol), this.nativeNode(location)),
		);
	}

	signatures(type: CompilerType, kind: 'call' | 'construct'): readonly CompilerSignature[] {
		return this.checker
			.getSignaturesOfType(
				this.requiredNative(type),
				kind === 'call' ? this.ts.SignatureKind.Call : this.ts.SignatureKind.Construct,
			)
			.map((signature) => this.wrap<CompilerSignature>(signature, 'signature'));
	}

	signatureAt(node: CompilerNode): CompilerSignature | undefined {
		const signature = this.checker.getSignatureFromDeclaration(
			this.nativeNode(node) as tsModule.SignatureDeclaration,
		);
		return signature == null ? undefined : this.wrap(signature, 'signature');
	}

	signatureInfo(signature: CompilerSignature): CompilerSignatureInfo {
		const native = this.unwrap<Signature>(signature);
		return {
			parameters: native.parameters.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol')),
			typeParameters: (native.typeParameters ?? []).map((type) => this.importType(type)),
			declaration: native.declaration == null ? undefined : this.importNode(native.declaration),
			returnType: this.importType(this.checker.getReturnTypeOfSignature(native)),
			hasTypePredicate: this.checker.getTypePredicateOfSignature(native) != null,
		};
	}

	private simpleFromSpec(spec: CompilerTypeSpec): SimpleType {
		switch (spec.kind) {
			case 'named': {
				const file = this.program
					.getSourceFiles()
					.find((file) => file.fileName.endsWith('lib.dom.d.ts'));
				const node = file?.statements.find(
					(node) => this.ts.isInterfaceDeclaration(node) && node.name.text === spec.name,
				);
				let target =
					node == null
						? spec.fallback === 'literal'
							? ({ kind: 'STRING_LITERAL', value: spec.name } as SimpleType)
							: ({ kind: 'ANY' } as SimpleType)
						: this.simple(this.typeAt(this.importNode(node)));
				if (target.kind === 'GENERIC_ARGUMENTS') {
					target = target.target;
				}
				return spec.typeArguments == null
					? target
					: {
							kind: 'GENERIC_ARGUMENTS',
							target,
							typeArguments: spec.typeArguments.map((spec) => this.simpleFromSpec(spec)),
						};
			}
			case 'object':
				return { kind: 'OBJECT', members: [] };
			case 'union':
				return { kind: 'UNION', types: spec.types.map((spec) => this.simpleFromSpec(spec)) };
			case 'array':
				return { kind: 'ARRAY', type: this.simpleFromSpec(spec.element) };
			case 'literal': {
				const kind =
					typeof spec.value === 'string'
						? 'STRING_LITERAL'
						: typeof spec.value === 'number'
							? 'NUMBER_LITERAL'
							: typeof spec.value === 'boolean'
								? 'BOOLEAN_LITERAL'
								: 'BIG_INT_LITERAL';
				return { kind, value: spec.value } as SimpleType;
			}
			default:
				return { kind: primitiveKinds[spec.kind] } as SimpleType;
		}
	}
}

const programRealpathCache = new WeakMap<Program, Map<string, tsModule.SourceFile>>();

function normalizeRealpathKey(ts: typeof tsModule, fileName: string): string {
	return ts.sys?.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase();
}

function getProgramRealpathLookup(
	ts: typeof tsModule,
	program: Program,
): Map<string, tsModule.SourceFile> {
	let realpaths = programRealpathCache.get(program);
	if (realpaths == null) {
		realpaths = new Map();
		for (const sourceFile of program.getSourceFiles()) {
			const sourceFileRealpath = ts.sys?.realpath?.(sourceFile.fileName);
			if (sourceFileRealpath != null) {
				const key = normalizeRealpathKey(ts, sourceFileRealpath);
				if (!realpaths.has(key)) {
					realpaths.set(key, sourceFile);
				}
			}
		}
		programRealpathCache.set(program, realpaths);
	}
	return realpaths;
}

function findSourceFileInProgram(
	ts: typeof tsModule,
	program: Program,
	resolvedFileName: string,
): tsModule.SourceFile | undefined {
	const exactMatch = program.getSourceFile(resolvedFileName);
	if (exactMatch != null) {
		return exactMatch;
	}

	const resolvedRealpath = ts.sys?.realpath?.(resolvedFileName);
	if (resolvedRealpath == null) {
		return undefined;
	}

	return getProgramRealpathLookup(ts, program).get(normalizeRealpathKey(ts, resolvedRealpath));
}

function relaxType(type: SimpleType): SimpleType {
	switch (type.kind) {
		case 'INTERSECTION':
		case 'UNION':
			return {
				...type,
				types: type.types.map((t) => relaxType(t)),
			};

		case 'ENUM':
			return {
				...type,
				types: type.types.map((t) => relaxType(t) as SimpleTypeEnumMember),
			};

		case 'ARRAY':
			return {
				...type,
				type: relaxType(type.type),
			};

		case 'PROMISE':
			return {
				...type,
				type: relaxType(type.type),
			};

		case 'OBJECT':
			return {
				name: type.name,
				kind: 'OBJECT',
			};
		case 'INTERFACE':
		case 'FUNCTION':
		case 'CLASS':
			return {
				name: type.name,
				kind: 'ANY',
			};

		case 'NUMBER_LITERAL':
			return { kind: 'NUMBER' };
		case 'STRING_LITERAL':
			return { kind: 'STRING' };
		case 'BOOLEAN_LITERAL':
			return { kind: 'BOOLEAN' };
		case 'BIG_INT_LITERAL':
			return { kind: 'BIG_INT' };

		case 'ENUM_MEMBER':
			return {
				...type,
				type: relaxType(type.type),
			} as SimpleTypeEnumMember;

		case 'ALIAS':
			return {
				...type,
				target: relaxType(type.target),
			};

		case 'NULL':
		case 'UNDEFINED':
			return { kind: 'ANY' };

		default:
			return type;
	}
}

const lazyRequire = createRequire(import.meta.url);

/** Standalone text host; callers close the returned operation in finally. */
export function createTypeScript6TextOperation(
	inputFiles: VirtualSourceFile[] | VirtualSourceFile,
	ts: typeof tsModule = lazyRequire('typescript'),
): TypeScript6CompilerOperation {
	// "sys" can be undefined when running in the browser
	const system: tsModule.System | undefined = ts.sys;

	// Convert arguments into virtual source files
	const files: IVirtualSourceFile[] = (Array.isArray(inputFiles) ? inputFiles : [inputFiles]).map(
		(file, index) =>
			typeof file === 'string'
				? {
						text: file,
						fileName: `auto-generated-${index}.ts`,
						entry: true,
					}
				: file,
	);

	const includeLib = files.some((file) => file.includeLib);
	const tsLibDir = includeLib ? dirname(lazyRequire.resolve('typescript')) : undefined;

	const readFile = (fileName: string): string | undefined => {
		const matchedFile = files.find((currentFile) => currentFile.fileName === fileName);
		if (matchedFile != null) {
			return matchedFile.text;
		}

		if (tsLibDir != null && !fileName.includes('/')) {
			fileName = join(tsLibDir, fileName);
		}

		if (existsSync(fileName)) {
			return readFileSync(fileName, 'utf8');
		}

		return undefined;
	};

	const fileExists = (fileName: string): boolean => {
		return files.some((currentFile) => currentFile.fileName === fileName);
	};

	const compilerOptions: tsModule.CompilerOptions = {
		module: ts.ModuleKind.ESNext,
		target: ts.ScriptTarget.ESNext,
		allowJs: true,
		sourceMap: false,
		strictNullChecks: true,
	};

	const program = ts.createProgram({
		rootNames: files.map((file) => file.fileName),
		options: compilerOptions,
		host: {
			writeFile: () => {},
			readFile,
			fileExists,
			getSourceFile(
				fileName: string,
				languageVersion: tsModule.ScriptTarget,
			): tsModule.SourceFile | undefined {
				const sourceText = this.readFile(fileName);
				if (sourceText == null) {
					return undefined;
				}

				return ts.createSourceFile(
					fileName,
					sourceText,
					languageVersion,
					true,
					fileName.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS,
				);
			},

			getCurrentDirectory() {
				return '.';
			},

			getDirectories(directoryName: string) {
				return system?.getDirectories(directoryName) ?? [];
			},

			getDefaultLibFileName(options: tsModule.CompilerOptions): string {
				return ts.getDefaultLibFileName(options);
			},

			getCanonicalFileName(fileName: string): string {
				return this.useCaseSensitiveFileNames() ? fileName : fileName.toLowerCase();
			},

			getNewLine(): string {
				return system?.newLine ?? '\n';
			},

			useCaseSensitiveFileNames() {
				return system?.useCaseSensitiveFileNames ?? false;
			},
		},
	});

	return new TypeScript6CompilerOperation(ts, program);
}
