import type * as Ast from 'typescript-7.1/ast';
import type * as Sync from 'typescript-7.1/sync';

import { findNodeAtLocation } from '@litlupe/web-component-analyzer';
import { createRequire } from 'module';
import { dirname, join } from 'node:path';

import type {
	LitCompiler,
	LitCompilerOperation,
	CompilerNode,
	CompilerLocation,
	CompilerType,
	CompilerSymbol,
	CompilerSignature,
	CompilerNodeField,
	CompilerNodeListField,
	CompilerNodeValueField,
	CompilerPrimitive,
	CompilerTypeSpec,
	CompilerTypeInfo,
	BindingComparisonOptions,
} from './compiler-interface.js';

import { GenericTypeViews } from './generic-type.js';
import { decoratorSettings, usesExplicitImportExtensions } from './util/compiler-options-util.js';
import { importSpecifier } from './util/import-specifier.js';

type VirtualType =
	| { kind: CompilerPrimitive | 'object' }
	| { kind: 'literal'; value: string | number | boolean | bigint }
	| { kind: 'unresolved'; text: string }
	| { kind: 'union' | 'intersection'; types: readonly CompilerType[] }
	| { kind: 'array'; element: CompilerType };

type Operand = Sync.Type | VirtualType;

/** Named translations only: numeric compiler enums never cross the boundary. */
export const typescript71KindAliases: Readonly<Record<string, string>> = {
	EndOfFileToken: 'EndOfFile',
	JSDocComment: 'JSDoc',
	JSDocTag: 'JSDocUnknownTag',
	AssertClause: 'ImportAttributes',
	AssertEntry: 'ImportAttribute',
};

export const typescript71GuardAliases: Readonly<Record<string, string>> = {
	ClassLike: 'ClassLikeDeclaration',
	FunctionLike: 'FunctionLikeDeclaration',
	GetAccessor: 'GetAccessorDeclaration',
	SetAccessor: 'SetAccessorDeclaration',
	MethodSignature: 'MethodSignatureDeclaration',
	PropertySignature: 'PropertySignatureDeclaration',
	TypeAssertionExpression: 'TypeAssertion',
	StringLiteralLike: 'StringLiteralLikeNode',
	Parameter: 'ParameterDeclaration',
	Constructor: 'ConstructorDeclaration',
	TypeParameter: 'TypeParameterDeclaration',
};

/** TS 6-only syntax shapes: the beta parser never emits these nodes. */
export const typescript71UnavailableKinds: readonly string[] = [
	'ShebangTrivia',
	'ImportTypeAssertionContainer',
	'Bundle',
	'JSDocMemberName',
	'JSDocUnknownType',
	'JSDocFunctionType',
	'JSDocNamepathType',
	'JSDocAuthorTag',
	'JSDocClassTag',
	'JSDocEnumTag',
	'CommaListExpression',
];

const primitiveFlags: Record<CompilerPrimitive, string> = {
	any: 'Any',
	unknown: 'Unknown',
	never: 'Never',
	string: 'String',
	number: 'Number',
	boolean: 'Boolean',
	bigint: 'BigInt',
	symbol: 'ESSymbol',
	null: 'Null',
	undefined: 'Undefined',
	void: 'Void',
};

/** The host owns the API, Snapshots, Overlays and disposal. No 7.1 module loads on import. */
export class TypeScript71Compiler implements LitCompiler {
	constructor(
		private readonly api: Sync.API,
		private readonly getSnapshot: () => Sync.Snapshot,
		private readonly configFileName: string,
	) {}

	withOperation<T>(callback: (operation: LitCompilerOperation) => T): T {
		const snapshot = this.getSnapshot();
		const project = snapshot.getConfiguredProject(this.configFileName);
		if (project == null) {
			throw new Error(`No configured Project for ${this.configFileName}`);
		}
		const operation = new TypeScript71CompilerOperation(
			this.api,
			snapshot,
			project,
			() => this.getSnapshot() === snapshot,
		);
		try {
			const result = callback(operation);
			if (result != null && typeof (result as { then?: unknown }).then === 'function') {
				throw new Error('Compiler operations must be synchronous');
			}
			return result;
		} finally {
			operation.close();
		}
	}
}

const lazyRequire = createRequire(import.meta.url);

const ts71ModifierNames = [
	'Private',
	'Protected',
	'Public',
	'Readonly',
	'Static',
	'Export',
	'Default',
] as const;
const ts71ModifierNameSet = new Set<string>(ts71ModifierNames);
const ts71BindingClimbKinds = new Set([
	'BindingElement',
	'ObjectBindingPattern',
	'ArrayBindingPattern',
	'VariableDeclaration',
	'VariableDeclarationList',
]);
const ts71ConverterPrimitives: Record<
	'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
	string
> = {
	String: 'string',
	Number: 'number',
	Boolean: 'boolean',
	Array: 'array',
	Object: 'object',
};
const ts71DirectivePartNames = new Set([
	'Part',
	'NodePart',
	'AttributePart',
	'BooleanAttributePart',
	'PropertyPart',
	'EventPart',
]);
const ts71NormalizedKindNames: Readonly<Record<string, string>> = {
	EndOfFile: 'EndOfFileToken',
	JSDoc: 'JSDocComment',
	JSDocUnknownTag: 'JSDocTag',
};

interface TypeScript71Runtime {
	readonly sync: typeof Sync;
	readonly ast: typeof Ast;
	readonly kinds: ReadonlyMap<number, string>;
	readonly dispatch: ReadonlyMap<string, (node: Ast.Node) => boolean>;
}

let ts71Runtime: TypeScript71Runtime | undefined;

function getTypeScript71Runtime(): TypeScript71Runtime {
	if (ts71Runtime != null) {
		return ts71Runtime;
	}
	const sync: typeof Sync = lazyRequire('typescript-7.1/sync');
	const ast: typeof Ast = lazyRequire('typescript-7.1/ast');
	const kinds = new Map<number, string>();
	const dispatch = new Map<string, (node: Ast.Node) => boolean>();
	for (const [name, value] of Object.entries(ast.SyntaxKind)) {
		if (typeof value !== 'number' || /^(First|Last|Count)/.test(name)) {
			continue;
		}
		const normalized = ts71NormalizedKindNames[name] ?? name;
		kinds.set(value, normalized);
		dispatch.set(normalized, (node) => node.kind === value);
	}
	for (const [name, alias] of Object.entries(typescript71KindAliases)) {
		const value = ast.SyntaxKind[alias as keyof typeof Ast.SyntaxKind];
		dispatch.set(name, (node) => node.kind === value);
	}
	for (const [key, value] of Object.entries(ast)) {
		if (!/^is[A-Z]/.test(key) || typeof value !== 'function') {
			continue;
		}
		dispatch.set(key.slice(2), value as (node: Ast.Node) => boolean);
	}
	for (const [name, alias] of Object.entries(typescript71GuardAliases)) {
		const guard = dispatch.get(alias);
		if (guard == null) {
			throw new Error(`Missing TypeScript 7.1 guard: ${alias}`);
		}
		dispatch.set(name, guard);
	}
	for (const name of typescript71UnavailableKinds) {
		dispatch.set(name, () => {
			throw new Error(`TypeScript 7.1 has no ${name} syntax`);
		});
	}
	ts71Runtime = { sync, ast, kinds, dispatch };
	return ts71Runtime;
}

export class TypeScript71CompilerOperation implements LitCompilerOperation {
	private _genericViews: GenericTypeViews | undefined;

	private get genericViews(): GenericTypeViews {
		this._genericViews ??= new GenericTypeViews(this);
		return this._genericViews;
	}

	resolveName(
		name: string,
		location: CompilerNode,
		includeGlobals = false,
	): CompilerSymbol | undefined {
		const meaning = this.sync.SymbolFlags.Value | this.sync.SymbolFlags.Alias;
		const symbol = this.checker.resolveName(
			name,
			meaning,
			this.nativeNode(location),
			!includeGlobals,
		);
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	decoratorSettings() {
		return decoratorSettings(this.program.getCompilerOptions(), this.sync.ScriptTarget.ES2022);
	}

	usesExplicitImportExtensions(): boolean {
		return usesExplicitImportExtensions(this.program.getCompilerOptions(), this.sync);
	}

	importSpecifier(from: string, to: string): string | undefined {
		const options = this.program.getCompilerOptions();
		const explicit = this.usesExplicitImportExtensions();
		const { ModuleKind } = this.sync;
		const source = this.program.getSourceFileMetadata(from);
		const mode =
			explicit && source?.impliedNodeFormat !== ModuleKind.ESNext
				? ModuleKind.CommonJS
				: ModuleKind.ESNext;
		const dirs = [
			source?.packageJsonDirectory,
			this.program.getSourceFileMetadata(to)?.packageJsonDirectory,
		];
		const rootFiles = dirs.flatMap((dir) => (dir ? [join(dir, 'package.json')] : []));
		// Read manifests in a disposable child snapshot so virtual files match module resolution.
		using manifests = rootFiles.length
			? this.snapshot.update({
					createPrograms: [
						{ rootFiles, compilerOptions: { resolveJsonModule: true, noLib: true, types: [] } },
					],
				})
			: undefined;
		using resolver = this.api.createModuleResolver(options);
		return importSpecifier(
			from,
			to,
			options,
			explicit,
			(specifier) =>
				resolver.resolveModuleName(specifier, dirname(from), mode, { snapshot: this.snapshot })
					.resolvedModule?.resolvedFileName,
			(name) => manifests?.operation.createdPrograms[0].getSourceFile(name)?.text,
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
			this.operand(this._genericViews?.get(operand)?.type ?? operand);
		}
		return this.genericViews.substitute(type, bindings);
	}

	unionTypes(types: readonly CompilerType[]): CompilerType {
		return this.wrapType({ kind: 'union', types });
	}

	private readonly sync: typeof Sync;
	private readonly ast: typeof Ast;
	private readonly handles = new Map<object, object>();
	private readonly interned = new Map<object, object>();
	private readonly cache = new Map<string, unknown>();
	private readonly javascriptComparisons = new Set<string>();
	private active = true;
	private readonly resolvedLocations = new Map<string, CompilerNode | undefined>();
	private readonly checker;
	private readonly program;
	private readonly kinds: ReadonlyMap<number, string>;
	private readonly dispatch: ReadonlyMap<string, (node: Ast.Node) => boolean>;

	constructor(
		private readonly api: Sync.API,
		private readonly snapshot: Sync.Snapshot,
		project: Sync.Project,
		private readonly isCurrent: () => boolean,
	) {
		const runtime = getTypeScript71Runtime();
		this.sync = runtime.sync;
		this.ast = runtime.ast;
		this.kinds = runtime.kinds;
		this.dispatch = runtime.dispatch;
		this.checker = project.checker;
		this.program = project.program;
	}

	close(): void {
		this._genericViews?.clear();
		this.active = false;
		this.resolvedLocations.clear();
		this.handles.clear();
		this.interned.clear();
		this.cache.clear();
		this.javascriptComparisons.clear();
	}

	private check(): void {
		if (!this.active) {
			throw new Error('Compiler operation has ended');
		}
		if (this.snapshot.isDisposed() || !this.isCurrent()) {
			throw new Error('Compiler Snapshot has expired');
		}
	}

	private memo<T>(key: string, read: () => T): T {
		this.check();
		if (!this.cache.has(key)) {
			this.cache.set(key, read());
		}
		return this.cache.get(key) as T;
	}

	private wrap<T extends { compilerHandle: string }>(
		value: object,
		compilerHandle: T['compilerHandle'],
	): T {
		this.check();
		let handle = this.interned.get(value);
		if (handle == null) {
			handle = Object.freeze({ compilerHandle });
			this.interned.set(value, handle);
			this.handles.set(handle, value);
		}
		return handle as T;
	}

	private unwrap<T>(handle: object): T {
		this.check();
		if (!this.handles.has(handle)) {
			throw new Error('Compiler handle belongs to another operation');
		}
		return this.handles.get(handle) as T;
	}

	private nativeNode(node: CompilerNode): Ast.Node {
		return this.unwrap(node);
	}

	private operand(type: CompilerType): Operand {
		return this.unwrap(type);
	}

	private requiredNative(type: CompilerType): Sync.Type {
		const value = this.operand(type);
		if (!('flags' in value)) {
			throw new Error('This operation requires a compiler-backed type');
		}
		return value;
	}

	private wrapNode(node: Ast.Node): CompilerNode {
		return this.wrap(node, 'node');
	}

	private wrapType(type: Operand): CompilerType {
		return this.wrap(type, 'type');
	}

	nodeAt(location: CompilerLocation): CompilerNode | undefined {
		this.check();
		const key = JSON.stringify(location);
		if (!this.resolvedLocations.has(key)) {
			this.resolvedLocations.set(key, findNodeAtLocation(location, this));
		}
		return this.resolvedLocations.get(key);
	}

	sourceFiles(): readonly CompilerNode[] {
		this.check();
		return this.sourceFileNames().flatMap((name) => {
			const file = this.sourceFile(name);
			return file == null ? [] : [file];
		});
	}

	sourceFileNames(): readonly string[] {
		return this.memo('fileNames', () => this.program.getSourceFileNames());
	}

	sourceFile(fileName: string): CompilerNode | undefined {
		return this.memo(`file:${fileName}`, () => {
			const file = this.program.getSourceFile(fileName);
			return file == null ? undefined : this.wrapNode(file);
		});
	}

	fileInfo(file: CompilerNode) {
		const source = this.nativeNode(file).getSourceFile();
		return this.memo(`fileInfo:${source.fileName}`, () => {
			const [isDefaultLibrary, isExternalLibrary] = this.api.batch(
				this.program.isSourceFileDefaultLibrary.gen(source),
				this.program.isSourceFileFromExternalLibrary.gen(source),
			);
			return {
				fileName: source.fileName,
				text: source.text,
				isDeclarationFile: source.isDeclarationFile,
				isDefaultLibrary,
				isExternalLibrary,
			};
		});
	}

	resolveModule(specifier: CompilerNode): CompilerNode | undefined {
		const node = this.nativeNode(specifier);
		if (!this.ast.isStringLiteralLikeNode(node)) {
			return undefined;
		}
		const module = this.program.getResolvedModuleFromModuleSpecifier(node);
		return module == null ? undefined : this.sourceFile(module.resolvedFileName);
	}

	kind(node: CompilerNode): string {
		const kind = this.nativeNode(node).kind;
		const name = this.kinds.get(kind);
		if (name == null) {
			throw new Error(`Unsupported TypeScript 7.1 kind: ${kind}`);
		}
		return name;
	}

	is(node: CompilerNode, kind: string): boolean {
		const native = this.nativeNode(node);
		const guard = this.dispatch.get(kind);
		if (guard == null) {
			throw new Error(`Unsupported compiler syntax name: ${kind}`);
		}
		return guard(native);
	}

	location(node: CompilerNode) {
		const n = this.nativeNode(node);
		return { fileName: n.getSourceFile().fileName, start: n.getStart(), end: n.getEnd() };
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
		return parent == null ? undefined : this.wrapNode(parent);
	}

	file(node: CompilerNode): CompilerNode {
		return this.wrapNode(this.nativeNode(node).getSourceFile());
	}

	children(node: CompilerNode): readonly CompilerNode[] {
		return [...this.nativeNode(node).childrenIter()].map((child) => this.wrapNode(child));
	}

	private field(node: CompilerNode, field: string): unknown {
		return (this.nativeNode(node) as unknown as Record<string, unknown>)[field];
	}

	node(node: CompilerNode, field: CompilerNodeField): CompilerNode | undefined {
		let value = this.field(node, field === 'default' ? 'defaultType' : field) as
			| Ast.Node
			| undefined;
		if (field === 'expression' && value == null && this.is(node, 'TypeReferenceNode')) {
			value = this.field(node, 'typeName') as Ast.Node | undefined;
		}
		if (field === 'questionToken' && value == null) {
			const postfix = this.field(node, 'postfixToken') as Ast.Node | undefined;
			if (postfix?.kind === this.ast.SyntaxKind.QuestionToken) {
				value = postfix;
			}
		}
		return value == null || typeof value !== 'object' || !('kind' in value)
			? undefined
			: this.wrapNode(value);
	}

	nodes(node: CompilerNode, field: CompilerNodeListField): readonly CompilerNode[] {
		return ((this.field(node, field) as readonly Ast.Node[] | undefined) ?? []).map((node) =>
			this.wrapNode(node),
		);
	}

	value(node: CompilerNode, field: CompilerNodeValueField): string | number | boolean | undefined {
		let value = this.field(node, field);
		if (field === 'escapedText') {
			const native = this.nativeNode(node);
			if (!this.ast.isIdentifier(native) && !this.ast.isPrivateIdentifier(native)) {
				return undefined;
			}
			const text = this.field(node, 'text');
			value = typeof text === 'string' && text.startsWith('__') ? `_${text}` : text;
		}
		if (field === 'comment' && Array.isArray(value)) {
			return this.ast.getTextOfJSDocComment(value as unknown as Ast.NodeArray<Ast.JSDocComment>);
		}
		if (field === 'operator' || field === 'token') {
			return typeof value === 'number' ? this.kinds.get(value) : undefined;
		}
		return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
			? value
			: undefined;
	}

	decorators(node: CompilerNode): readonly CompilerNode[] {
		return this.nodes(node, 'modifiers').filter((node) => this.is(node, 'Decorator'));
	}

	modifiers(node: CompilerNode): readonly string[] {
		const names = new Set<string>();
		let current: CompilerNode | undefined = node;
		do {
			for (const modifier of this.nodes(current, 'modifiers')) {
				const name = this.kind(modifier).replace(/Keyword$/, '');
				if (ts71ModifierNameSet.has(name)) {
					names.add(name);
				}
			}
			// Combined flags climb binding patterns, VariableDeclaration and its declaration list.
			if (!ts71BindingClimbKinds.has(this.kind(current))) {
				break;
			}
			current = this.parent(current);
		} while (current != null);
		return ts71ModifierNames.filter((name) => names.has(name));
	}

	jsDocTags(node: CompilerNode): readonly CompilerNode[] {
		return this.ast.getJSDocTags(this.nativeNode(node)).map((node) => this.wrapNode(node));
	}

	leadingComments(text: string, position: number) {
		this.check();
		return (this.ast.getLeadingCommentRanges(text, position) ?? []).map((range) => ({
			start: range.pos,
			end: range.end,
		}));
	}

	typeAt(node: CompilerNode, options?: { relaxed?: boolean }): CompilerType {
		const type = this.wrapType(this.checker.getTypeAtLocation(this.nativeNode(node)));
		return options?.relaxed ? this.relaxInferredType(type) : type;
	}

	private relaxInferredType(type: CompilerType): CompilerType {
		const info = this.typeInfo(type);
		if (info.kind === 'literal') {
			return this.typeFromSpec({
				kind: typeof info.literal as 'string' | 'number' | 'boolean' | 'bigint',
			});
		}
		if (info.kind === 'null' || info.kind === 'undefined') {
			return this.typeFromSpec({ kind: 'any' });
		}
		if (info.kind === 'union' || info.kind === 'intersection') {
			return this.wrapType({
				kind: info.kind,
				types: this.constituents(type).map((type) => this.relaxInferredType(type)),
			});
		}
		const operand = this.operand(type);
		const native = 'flags' in operand ? operand : undefined;
		if (native != null && this.checker.isArrayType(native)) {
			const element = this.typeArguments(type)[0];
			return this.wrapType({
				kind: 'array',
				element:
					element == null ? this.typeFromSpec({ kind: 'any' }) : this.relaxInferredType(element),
			});
		}
		if (
			native != null &&
			(native.isClassOrInterface() ||
				this.checker.getSignaturesOfType(native, this.sync.SignatureKind.Call).length > 0)
		) {
			return this.typeFromSpec({ kind: 'any' });
		}
		return info.kind === 'object' ? this.typeFromSpec({ kind: 'object' }) : type;
	}

	typeFromTypeNode(node: CompilerNode): CompilerType {
		return this.wrapType(this.checker.getTypeFromTypeNode(this.nativeNode(node) as Ast.TypeNode));
	}

	typeFromSpec(spec: CompilerTypeSpec): CompilerType {
		this.check();
		switch (spec.kind) {
			case 'named': {
				const file = this.sourceFiles().find((file) =>
					this.fileInfo(file).fileName.endsWith('lib.dom.d.ts'),
				);
				const node =
					file == null
						? undefined
						: this.nodes(file, 'statements').find(
								(node) =>
									this.is(node, 'InterfaceDeclaration') &&
									this.value(this.node(node, 'name')!, 'text') === spec.name,
							);
				if (node == null) {
					return this.typeFromSpec(
						spec.fallback === 'literal' ? { kind: 'literal', value: spec.name } : { kind: 'any' },
					);
				}
				const type = this.typeAt(node);
				if (spec.typeArguments == null) {
					return type;
				}
				const parameters = this.nodes(node, 'typeParameters');
				const result = this.substitute(
					type,
					parameters.map((parameter, index) => ({
						parameter: this.typeAt(parameter),
						type: this.typeFromSpec(spec.typeArguments![index] ?? { kind: 'any' }),
					})),
				);
				return result.status === 'supported'
					? result.type
					: this.wrapType({
							kind: 'unresolved',
							text: `${spec.name}<${spec.typeArguments.map((arg) => this.typeText(this.typeFromSpec(arg))).join(', ')}>`,
						});
			}
			case 'literal':
				return this.wrapType({ kind: 'literal', value: spec.value });
			case 'union':
				return this.wrapType({
					kind: 'union',
					types: spec.types.map((type) => this.typeFromSpec(type)),
				});
			case 'array':
				return this.wrapType({ kind: 'array', element: this.typeFromSpec(spec.element) });
			case 'string':
				return this.memo('spec:string', () => this.wrapType(this.checker.getStringType()));
			case 'number':
				return this.memo('spec:number', () => this.wrapType(this.checker.getNumberType()));
			case 'boolean':
				return this.memo('spec:boolean', () => this.wrapType(this.checker.getBooleanType()));
			default:
				return this.wrapType({ kind: spec.kind });
		}
	}

	references(type: CompilerType, parameters: readonly CompilerType[]): boolean {
		for (const operand of [type, ...parameters]) {
			this.operand(this._genericViews?.get(operand)?.type ?? operand);
		}
		return this.genericViews.affected(type, new Map(parameters.map((type) => [type, type])));
	}

	directiveValue(type: CompilerType): CompilerType | undefined {
		const native = this.requiredNative(type);
		return (native.getAliasSymbol()?.name ?? native.getSymbol()?.name) === 'DirectiveFn'
			? this.typeArguments(type)[0]
			: undefined;
	}

	genericShape(type: CompilerType): 'array' | 'tuple' | 'object' | 'unsupported' | 'leaf' {
		const value = this.operand(this._genericViews?.get(type)?.type ?? type);
		if (!('flags' in value)) {
			return value.kind === 'array' ? 'array' : value.kind === 'object' ? 'object' : 'leaf';
		}
		if (
			value.flags & (this.sync.TypeFlags.Conditional | this.sync.TypeFlags.IndexedAccess) ||
			(value.isObjectType() && value.objectFlags & this.sync.ObjectFlags.Mapped)
		) {
			return 'unsupported';
		}
		return value.isTupleType()
			? 'tuple'
			: this.checker.isArrayType(value) || value.getSymbol()?.name === 'ReadonlyArray'
				? 'array'
				: value.isObjectType()
					? 'object'
					: 'leaf';
	}

	isReadonlyArray(type: CompilerType): boolean {
		const value = this.operand(this._genericViews?.get(type)?.type ?? type);
		return (
			'flags' in value &&
			this.checker.getIndexInfoOfType(value, this.sync.IndexKind.Number)?.isReadonly === true
		);
	}

	typeInfo(type: CompilerType): CompilerTypeInfo {
		type = this._genericViews?.get(type)?.type ?? type;
		const value = this.operand(type);
		if (!('flags' in value) && value.kind === 'unresolved') {
			return { kind: 'unknown' };
		}
		if (!('flags' in value)) {
			return value.kind === 'literal'
				? { kind: 'literal', literal: value.value }
				: { kind: value.kind === 'array' ? 'object' : value.kind };
		}
		// Boolean is internally a union of true/false, but has primitive semantics.
		const primitive = (Object.keys(primitiveFlags) as CompilerPrimitive[]).find(
			(key) =>
				value.flags & this.sync.TypeFlags[primitiveFlags[key] as keyof typeof Sync.TypeFlags],
		);
		if (primitive != null) {
			return { kind: primitive };
		}
		if (value.flags & this.sync.TypeFlags.UniqueESSymbol) {
			return { kind: 'symbol', name: value.getSymbol()?.name };
		}
		if (value.isLiteralType()) {
			return { kind: 'literal', literal: value.value };
		}
		if (value.isUnionType()) {
			return { kind: 'union' };
		}
		if (value.isIntersectionType()) {
			return { kind: 'intersection' };
		}
		return {
			kind: value.isTypeParameter() ? 'typeParameter' : 'object',
			name: value.getAliasSymbol()?.name ?? value.getSymbol()?.name,
		};
	}

	typeText(type: CompilerType, format: 'display' | 'expanded' | 'native' = 'display'): string {
		const generic = this._genericViews?.text(type);
		if (generic != null) {
			return generic;
		}
		const value = this.operand(type);
		if (!('flags' in value) && value.kind === 'unresolved') {
			return value.text;
		}
		if ('flags' in value) {
			return this.memo(`text:${value.id}:${format}`, () =>
				this.checker.typeToString(
					value,
					undefined,
					format === 'expanded' ? this.sync.TypeFormatFlags.InTypeAlias : undefined,
				),
			);
		}
		if (value.kind === 'union' || value.kind === 'intersection') {
			return value.types
				.map((type) => this.typeText(type, format))
				.join(value.kind === 'union' ? ' | ' : ' & ');
		}
		if (value.kind === 'array') {
			return `(${this.typeText(value.element, format)})[]`;
		}
		if (value.kind !== 'literal') {
			return value.kind;
		}
		return typeof value.value === 'string'
			? JSON.stringify(value.value)
			: `${value.value}${typeof value.value === 'bigint' ? 'n' : ''}`;
	}

	constituents(type: CompilerType): readonly CompilerType[] {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.constituents(view.type).map((child) =>
				this.genericViews.create(child, view.bindings),
			);
		}
		const value = this.operand(type);
		if (!('flags' in value)) {
			return value.kind === 'union' || value.kind === 'intersection' ? value.types : [];
		}
		return value.isUnionType() || value.isIntersectionType()
			? value.getTypes().map((type) => this.wrapType(type))
			: [];
	}

	typeArguments(type: CompilerType): readonly CompilerType[] {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.typeArguments(view.type).map((child) =>
				this.genericViews.create(child, view.bindings),
			);
		}
		const value = this.operand(type);
		if (!('flags' in value)) {
			return value.kind === 'array' ? [value.element] : [];
		}
		const alias = value.getAliasTypeArguments();
		return (
			alias.length > 0 ? alias : value.isTypeReference() ? this.checker.getTypeArguments(value) : []
		).map((type) => this.wrapType(type));
	}

	constraint(type: CompilerType): CompilerType | undefined {
		const native = this.operand(type);
		if (!('flags' in native)) {
			return undefined;
		}
		const value = this.checker.getBaseConstraintOfType(native);
		return value == null ? undefined : this.wrapType(value);
	}

	nonNullable(type: CompilerType): CompilerType {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.genericViews.create(this.nonNullable(view.type), view.bindings);
		}
		const value = this.operand(type);
		return 'flags' in value
			? this.wrapType(this.checker.getNonNullableType(value))
			: this.project(type, (child) => !['null', 'undefined'].includes(this.typeInfo(child).kind));
	}

	properties(type: CompilerType): readonly CompilerSymbol[] {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.properties(view.type).map((symbol) =>
				this.genericViews.projectSymbol(symbol, view.bindings),
			);
		}
		const native = this.operand(type);
		return 'flags' in native
			? this.checker
					.getPropertiesOfType(native)
					.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol'))
			: [];
	}

	property(type: CompilerType, name: string): CompilerSymbol | undefined {
		const view = this._genericViews?.get(type);
		if (view) {
			const symbol = this.property(view.type, name);
			return symbol && this.genericViews.projectSymbol(symbol, view.bindings);
		}
		const native = this.operand(type);
		if (!('flags' in native)) {
			return undefined;
		}
		const symbol = this.checker.getPropertyOfType(native, name);
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	symbolAt(node: CompilerNode): CompilerSymbol | undefined {
		const symbol = this.checker.getSymbolAtLocation(this.nativeNode(node));
		return symbol == null ? undefined : this.wrap(symbol, 'symbol');
	}

	symbolInfo(symbol: CompilerSymbol) {
		symbol = this._genericViews?.symbolView(symbol)?.symbol ?? symbol;
		const value = this.unwrap<Sync.Symbol>(symbol);
		return {
			name: value.name,
			isAlias: !!(value.flags & this.sync.SymbolFlags.Alias),
			isOptional: !!(value.flags & this.sync.SymbolFlags.Optional),
		};
	}

	aliasedSymbol(symbol: CompilerSymbol): CompilerSymbol {
		return this.wrap(this.checker.getAliasedSymbol(this.unwrap(symbol)), 'symbol');
	}

	declarations(symbol: CompilerSymbol): readonly CompilerNode[] {
		symbol = this._genericViews?.symbolView(symbol)?.symbol ?? symbol;
		const native = this.unwrap<Sync.Symbol>(symbol);
		const value = native.valueDeclaration;
		const declarations =
			value == null
				? native.declarations
				: [
						value,
						...native.declarations.filter(
							(handle) => handle.index !== value.index || handle.path !== value.path,
						),
					];
		return declarations.flatMap((handle) => {
			const node = handle.resolve();
			return node == null ? [] : [this.wrapNode(node)];
		});
	}

	exports(symbol: CompilerSymbol): readonly CompilerSymbol[] {
		return this.checker
			.getExportsOfModule(this.unwrap(symbol))
			.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol'));
	}

	typeOfSymbol(symbol: CompilerSymbol, location: CompilerNode): CompilerType {
		const view = this._genericViews?.symbolView(symbol);
		if (view) {
			return this.genericViews.create(this.typeOfSymbol(view.symbol, location), view.bindings);
		}
		return this.wrapType(
			this.checker.getTypeOfSymbolAtLocation(this.unwrap(symbol), this.nativeNode(location)),
		);
	}

	signatures(type: CompilerType, kind: 'call' | 'construct'): readonly CompilerSignature[] {
		const view = this._genericViews?.get(type);
		if (view) {
			return this.signatures(view.type, kind).map((signature) =>
				this.genericViews.projectSignature(signature, view.bindings),
			);
		}
		const native = this.operand(type);
		if (!('flags' in native)) {
			return [];
		}
		return this.checker
			.getSignaturesOfType(
				native,
				kind === 'call' ? this.sync.SignatureKind.Call : this.sync.SignatureKind.Construct,
			)
			.map((signature) => this.wrap<CompilerSignature>(signature, 'signature'));
	}

	signatureAt(node: CompilerNode): CompilerSignature | undefined {
		const signature = this.checker.getSignatureFromDeclaration(
			this.nativeNode(node) as Ast.Declaration,
		);
		return signature == null ? undefined : this.wrap(signature, 'signature');
	}

	signatureInfo(signature: CompilerSignature) {
		const generic = this._genericViews?.signatureInfo(signature);
		if (generic) {
			return generic;
		}
		const value = this.unwrap<Sync.Signature>(signature);
		const [parameters, typeParameters, returnType, predicate, declaration] = this.api.batch(
			value.getParameters.gen(),
			value.getTypeParameters.gen(),
			value.getReturnType.gen(),
			this.checker.getTypePredicateOfSignature.gen(value),
			(function* () {
				return value.declaration == null ? undefined : yield* value.declaration.resolve.gen();
			})(),
		);
		return {
			parameters: parameters.map((symbol) => this.wrap<CompilerSymbol>(symbol, 'symbol')),
			typeParameters: typeParameters.map((type) => this.wrapType(type)),
			returnType: this.wrapType(returnType),
			hasTypePredicate: predicate != null,
			declaration: declaration == null ? undefined : this.wrapNode(declaration),
		};
	}

	isAssignableTo(
		value: CompilerType,
		target: CompilerType,
		options: BindingComparisonOptions = {},
	): boolean {
		const v = this.operand(this._genericViews?.get(value)?.type ?? value),
			t = this.operand(this._genericViews?.get(target)?.type ?? target);
		// Unavailable native instantiation is explicit uncertainty, not `any`.
		// It cannot establish an incompatibility for a user diagnostic.
		if (
			(!('flags' in v) && v.kind === 'unresolved') ||
			(!('flags' in t) && t.kind === 'unresolved')
		) {
			return true;
		}
		const generic = this._genericViews?.compare(value, target, options);
		if (generic != null) {
			return generic;
		}
		if ('flags' in v && 'flags' in t) {
			const result = this.checker.isTypeAssignableTo(v, t);
			if (result || (!options.javascript && options.compare == null)) {
				return result;
			}
		}
		const custom = options.compare?.(target, value);
		if (custom != null) {
			return custom;
		}
		const vi = this.typeInfo(value),
			ti = this.typeInfo(target);
		if (vi.kind === 'never') {
			return true;
		}
		if (ti.kind === 'never') {
			return false;
		}
		if (vi.kind === 'any' || ti.kind === 'any' || ti.kind === 'unknown') {
			return true;
		}
		if (options.javascript && (vi.kind === 'null' || vi.kind === 'undefined')) {
			return true;
		}
		if (vi.kind === 'union') {
			return this.constituents(value).every((child) => this.isAssignableTo(child, target, options));
		}
		if (ti.kind === 'union') {
			return this.constituents(target).some((child) => this.isAssignableTo(value, child, options));
		}
		if (ti.kind === 'intersection') {
			return this.constituents(target).every((child) => this.isAssignableTo(value, child, options));
		}
		if (vi.kind === 'intersection') {
			return this.constituents(value).some((child) => this.isAssignableTo(child, target, options));
		}
		if (!('flags' in t) && t.kind === 'object') {
			return true;
		}
		if (
			options.javascript &&
			'flags' in v &&
			'flags' in t &&
			vi.kind === 'object' &&
			ti.kind === 'object'
		) {
			return this.isAssignableJavaScript(value, target, options);
		}
		if ('flags' in v && 'flags' in t) {
			return false;
		}
		if (ti.kind === 'literal') {
			return vi.kind === 'literal' && vi.literal === ti.literal;
		}
		if (vi.kind === 'literal') {
			return typeof vi.literal === ti.kind;
		}
		if (!('flags' in t) && t.kind === 'array') {
			if (!('flags' in v) && v.kind === 'array') {
				return this.isAssignableTo(v.element, t.element, options);
			}
			if ('flags' in v && (this.checker.isArrayType(v) || v.isTupleType())) {
				return this.typeArguments(value).every((child) =>
					this.isAssignableTo(child, t.element, options),
				);
			}
			return false;
		}
		if (!('flags' in v) && v.kind === 'array' && 'flags' in t && this.checker.isArrayType(t)) {
			const [element] = this.typeArguments(target);
			return element != null && this.isAssignableTo(v.element, element, options);
		}
		return vi.kind === ti.kind && vi.kind !== 'object' && vi.kind !== 'typeParameter';
	}

	private isAssignableJavaScript(
		value: CompilerType,
		target: CompilerType,
		options: BindingComparisonOptions,
	): boolean {
		const key = `${this.requiredNative(value).id}:${this.requiredNative(target).id}`;
		if (this.javascriptComparisons.has(key)) {
			return true;
		}
		this.javascriptComparisons.add(key);
		try {
			const compare = (value: CompilerType, target: CompilerType) =>
				this.isAssignableTo(value, target, options);
			const targetShape = this.genericShape(target),
				valueShape = this.genericShape(value);
			if (targetShape === 'unsupported' || valueShape === 'unsupported') {
				return true;
			}
			if (['array', 'tuple'].includes(targetShape)) {
				if (!['array', 'tuple'].includes(valueShape)) {
					return false;
				}
				const ta = this.typeArguments(target),
					va = this.typeArguments(value);
				return targetShape === 'array'
					? va.every((child) => compare(child, ta[0]))
					: ta.length === va.length && ta.every((child, index) => compare(va[index], child));
			}
			for (const kind of ['call', 'construct'] as const) {
				const signatures = this.signatures(target, kind),
					sources = this.signatures(value, kind);
				if (
					!signatures.every((signature) =>
						sources.some((candidate) => {
							const a = this.signatureInfo(signature),
								b = this.signatureInfo(candidate);
							for (let index = 0; index < b.parameters.length; index++) {
								const bn = this.declarations(b.parameters[index])[0];
								if (!bn) {
									return true;
								}
								if (index >= a.parameters.length) {
									if (
										this.node(bn, 'questionToken') ||
										this.node(bn, 'initializer') ||
										this.node(bn, 'dotDotDotToken')
									) {
										continue;
									}
									return false;
								}
								const an = this.declarations(a.parameters[index])[0];
								if (!an) {
									return true;
								}
								// Rest and generic signatures require instantiation the beta cannot
								// request under relaxed compiler options. Avoid a false positive.
								if (
									this.node(an, 'dotDotDotToken') ||
									this.node(bn, 'dotDotDotToken') ||
									a.typeParameters.length ||
									b.typeParameters.length
								) {
									return true;
								}
								const at = this.typeOfSymbol(a.parameters[index], an),
									bt = this.typeOfSymbol(b.parameters[index], bn);
								if (!compare(at, bt) && !compare(bt, at)) {
									return false;
								}
							}
							return (
								this.typeInfo(a.returnType).kind === 'void' || compare(b.returnType, a.returnType)
							);
						}),
					)
				) {
					return false;
				}
			}
			for (const property of this.properties(target)) {
				const info = this.symbolInfo(property),
					member = this.property(value, info.name);
				if (!member) {
					if (info.isOptional) {
						continue;
					}
					return false;
				}
				if (!info.isOptional && this.symbolInfo(member).isOptional) {
					return false;
				}
				const an = this.declarations(property)[0],
					bn = this.declarations(member)[0];
				if (an && bn && !compare(this.typeOfSymbol(member, bn), this.typeOfSymbol(property, an))) {
					return false;
				}
			}
			return true;
		} finally {
			this.javascriptComparisons.delete(key);
		}
	}

	contains(type: CompilerType, kind: CompilerPrimitive): boolean {
		type = this._genericViews?.get(type)?.type ?? type;
		const info = this.typeInfo(type),
			value = this.operand(type);
		if (info.kind === 'union') {
			return this.constituents(type).some((child) => this.contains(child, kind));
		}
		if (info.kind === 'intersection') {
			return this.constituents(type).every((child) => this.contains(child, kind));
		}
		if (kind === 'symbol' && 'flags' in value && value.flags & this.sync.TypeFlags.UniqueESSymbol) {
			return false;
		}
		return info.kind === kind;
	}

	matchesPropertyConverter(
		type: CompilerType,
		converter: 'String' | 'Number' | 'Boolean' | 'Array' | 'Object',
		options?: { matchAny?: boolean },
	): boolean {
		type = this._genericViews?.get(type)?.type ?? type;
		const info = this.typeInfo(type),
			value = this.operand(type);
		if (!('flags' in value) && value.kind === 'unresolved') {
			return true;
		}
		if (info.kind === 'any') {
			return options?.matchAny ?? false;
		}
		if (info.kind === 'intersection') {
			return this.constituents(type).every((child) =>
				this.matchesPropertyConverter(child, converter, options),
			);
		}
		if (info.kind === 'union') {
			return this.constituents(type).some((child) =>
				this.matchesPropertyConverter(child, converter, options),
			);
		}
		const primitive = ts71ConverterPrimitives[converter];
		if (info.kind === primitive || (info.kind === 'literal' && typeof info.literal === primitive)) {
			if (converter !== 'Object') {
				return true;
			}
			if (!('flags' in value)) {
				return false;
			}
			return (
				!this.checker.isArrayType(value) &&
				!value.isTupleType() &&
				!((value.getSymbol()?.flags ?? 0) & this.sync.SymbolFlags.Class) &&
				!['Date', 'Promise'].includes(value.getSymbol()?.name ?? '')
			);
		}
		return (
			converter === 'Array' &&
			((!('flags' in value) && value.kind === 'array') ||
				('flags' in value && (value.isTupleType() || this.checker.isArrayType(value))))
		);
	}

	isPrimitive(type: CompilerType): boolean {
		const info = this.typeInfo(type);
		if (info.kind === 'union') {
			return this.constituents(type).every((child) => this.isPrimitive(child));
		}
		if (info.kind === 'intersection') {
			return this.constituents(type).some((child) => this.isPrimitive(child));
		}
		type = this._genericViews?.get(type)?.type ?? type;
		const operand = this.operand(type);
		if (!('flags' in operand) && operand.kind === 'unresolved') {
			return true;
		}
		if (info.kind === 'typeParameter' || ('flags' in operand && operand.isIndexedAccessType())) {
			const constraint = this.constraint(type);
			return constraint != null && constraint !== type && this.isPrimitive(constraint);
		}
		if (info.kind === 'object') {
			// SimpleType treats an empty anonymous object (including a callable one) as any.
			return !('flags' in operand)
				? operand.kind === 'object'
				: operand.isObjectType() &&
						!!(operand.objectFlags & this.sync.ObjectFlags.Anonymous) &&
						operand.getProperties().length === 0;
		}
		return !['unknown', 'never', 'typeParameter'].includes(info.kind);
	}

	isDirective(type: CompilerType, version?: 1 | 2): boolean {
		type = this._genericViews?.get(type)?.type ?? type;
		const value = this.operand(type);
		if (!('flags' in value)) {
			return false;
		}
		const [alias, symbol] = this.api.batch(value.getAliasSymbol.gen(), value.getSymbol.gen());
		const names = [alias?.name, symbol?.name];
		if (
			version !== 1 &&
			symbol?.name === 'DirectiveResult' &&
			!!(symbol.flags & this.sync.SymbolFlags.Interface)
		) {
			return true;
		}
		if (version === 2) {
			return false;
		}
		if (names.includes('DirectiveFn')) {
			return true;
		}
		const signatures = value.getCallSignatures();
		if (names.includes('Directive') && signatures.length > 0) {
			return true;
		}
		return signatures.some((signature) => {
			const [parameters, returnType] = this.api.batch(
				signature.getParameters.gen(),
				signature.getReturnType.gen(),
			);
			if (parameters.length === 0 || !(returnType.flags & this.sync.TypeFlags.Void)) {
				return false;
			}
			const arg = this.wrapType(this.checker.getParameterType(signature, 0));
			const members = this.typeInfo(arg).kind === 'union' ? this.constituents(arg) : [arg];
			return members.every((member) =>
				ts71DirectivePartNames.has(this.typeInfo(member).name ?? ''),
			);
		});
	}

	private isNothing(type: CompilerType): boolean {
		const value = this.operand(type);
		// Match declaration identity through aliases; noChange and ordinary symbols do not match.
		if (!('flags' in value) || !(value.flags & this.sync.TypeFlags.UniqueESSymbol)) {
			return false;
		}
		const symbol = value.getSymbol();
		if (symbol?.name !== 'nothing') {
			return false;
		}
		return symbol.declarations.some((handle) => {
			const declaration = handle.resolve();
			if (declaration == null) {
				return false;
			}
			const initializer = (declaration as Ast.VariableDeclaration).initializer;
			return (
				initializer == null || /^Symbol\.for\(["']lit-nothing["']\)$/.test(initializer.getText())
			);
		});
	}

	containsNothing(type: CompilerType): boolean {
		type = this._genericViews?.get(type)?.type ?? type;
		return (
			this.isNothing(type) ||
			(this.typeInfo(type).kind === 'union' &&
				this.constituents(type).some((child) => this.containsNothing(child)))
		);
	}

	private project(type: CompilerType, keep: (type: CompilerType) => boolean): CompilerType {
		if (this.typeInfo(type).kind !== 'union') {
			return type;
		}
		const members = this.constituents(type).filter(keep);
		return members.length === 1 ? members[0] : this.wrapType({ kind: 'union', types: members });
	}

	withoutSymbols(type: CompilerType): CompilerType {
		type = this._genericViews?.get(type)?.type ?? type;
		return this.project(type, (child) => this.typeInfo(child).kind !== 'symbol');
	}

	withoutNothing(type: CompilerType): CompilerType {
		type = this._genericViews?.get(type)?.type ?? type;
		return this.project(type, (child) => !this.isNothing(child));
	}

	withoutUndefined(type: CompilerType): CompilerType {
		type = this._genericViews?.get(type)?.type ?? type;
		return this.project(type, (child) => this.typeInfo(child).kind !== 'undefined');
	}

	isEventListener(type: CompilerType, location: CompilerNode): boolean {
		this.nativeNode(location);
		const visit = (
			type: CompilerType,
			optional: boolean,
			object: boolean,
			seen: Set<CompilerType>,
		): boolean => {
			if (seen.has(type)) {
				return false;
			}
			const next = new Set(seen).add(type),
				info = this.typeInfo(type);
			if (info.kind === 'any' || info.kind === 'unknown') {
				return true;
			}
			if (info.kind === 'union') {
				const members = this.constituents(type).filter(
					(child) => !optional || !['null', 'undefined'].includes(this.typeInfo(child).kind),
				);
				return members.length > 0 && members.every((child) => visit(child, optional, object, next));
			}
			const value = this.operand(type);
			if (!('flags' in value)) {
				return false;
			}
			if (info.kind === 'typeParameter') {
				const constraint = this.constraint(type);
				return constraint != null && visit(constraint, optional, object, next);
			}
			if (value.getCallSignatures().length > 0) {
				return true;
			}
			if (!object) {
				return false;
			}
			const handler = this.property(type, 'handleEvent');
			return (
				handler != null &&
				!this.symbolInfo(handler).isOptional &&
				visit(this.typeOfSymbol(handler, location), false, false, next)
			);
		};
		return visit(type, true, true, new Set());
	}

	literalValues(type: CompilerType): readonly (string | number | boolean | bigint)[] {
		if (this.typeInfo(type).kind !== 'union') {
			return [];
		}
		return this.constituents(type).flatMap((child) => {
			const info = this.typeInfo(child);
			return info.kind === 'literal' && info.literal != null ? [info.literal] : [];
		});
	}
}
