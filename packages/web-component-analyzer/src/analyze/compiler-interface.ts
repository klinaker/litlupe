/** Opaque, operation-scoped handles. Never retain these in analyzer caches. */
export interface CompilerNode {
	readonly compilerHandle: 'node';
}

export interface CompilerType {
	readonly compilerHandle: 'type';
}

export interface CompilerSymbol {
	readonly compilerHandle: 'symbol';
}

export interface CompilerSignature {
	readonly compilerHandle: 'signature';
}

/** Plain data: safe to retain across operations, provided file contents still match. */
export interface CompilerLocation {
	fileName: string;
	start: number;
	end: number;
}

/** Names, never compiler-specific SyntaxKind numbers. Composite guards use is(). */
export type CompilerNodeField =
	| 'name'
	| 'expression'
	| 'initializer'
	| 'body'
	| 'type'
	| 'typeName'
	| 'qualifier'
	| 'constraint'
	| 'default'
	| 'left'
	| 'right'
	| 'operand'
	| 'literal'
	| 'head'
	| 'tag'
	| 'template'
	| 'moduleSpecifier'
	| 'importClause'
	| 'namedBindings'
	| 'propertyName'
	| 'questionToken'
	| 'dotDotDotToken'
	| 'typeExpression'
	| 'tagName';

export type CompilerNodeListField =
	| 'arguments'
	| 'elements'
	| 'heritageClauses'
	| 'members'
	| 'modifiers'
	| 'parameters'
	| 'properties'
	| 'statements'
	| 'templateSpans'
	| 'typeParameters'
	| 'types'
	| 'tags'
	| 'jsDoc';

export type CompilerNodeValueField =
	| 'text'
	| 'escapedText'
	| 'comment'
	| 'isTypeOnly'
	| 'operator'
	| 'token';

export type CompilerPrimitive =
	| 'any'
	| 'unknown'
	| 'never'
	| 'string'
	| 'number'
	| 'boolean'
	| 'bigint'
	| 'symbol'
	| 'null'
	| 'undefined'
	| 'void';

/** HTML data and parsed JSDoc types have no compiler node. No compiler objects here. */
export type CompilerTypeSpec =
	| { kind: CompilerPrimitive }
	| { kind: 'literal'; value: string | number | boolean | bigint }
	| { kind: 'union'; types: readonly CompilerTypeSpec[] }
	| { kind: 'array'; element: CompilerTypeSpec }
	| { kind: 'object' }
	| {
			kind: 'named';
			name: string;
			typeArguments?: readonly CompilerTypeSpec[];
			fallback?: 'literal';
	  };

export interface CompilerTypeInfo {
	kind: CompilerPrimitive | 'literal' | 'union' | 'intersection' | 'object' | 'typeParameter';
	name?: string;
	literal?: string | number | boolean | bigint;
}

export interface CompilerFileInfo {
	fileName: string;
	text: string;
	isDeclarationFile: boolean;
	isDefaultLibrary: boolean;
	isExternalLibrary: boolean;
}

export interface CompilerSymbolInfo {
	name: string;
	isAlias: boolean;
	isOptional: boolean;
}

export interface CompilerSignatureInfo {
	parameters: readonly CompilerSymbol[];
	typeParameters: readonly CompilerType[];
	declaration?: CompilerNode;
	returnType: CompilerType;
	hasTypePredicate: boolean;
}

/** One immutable Program/Snapshot, held until the synchronous callback returns. */
export interface CompilerOperation {
	sourceFiles(): readonly CompilerNode[];
	sourceFile(fileName: string): CompilerNode | undefined;
	fileInfo(file: CompilerNode): CompilerFileInfo;
	resolveModule(specifier: CompilerNode): CompilerNode | undefined;
	kind(node: CompilerNode): string;
	/** SyntaxKind name or a composite: ClassLike, FunctionLike, CallLikeExpression, StringLiteralLike. */
	is(node: CompilerNode, kind: string): boolean;
	location(node: CompilerNode): CompilerLocation;
	/** Resolve plain metadata in this operation; implementations may memoize until close. */
	nodeAt(location: CompilerLocation): CompilerNode | undefined;
	start(node: CompilerNode, includeJsDoc?: boolean): number;
	fullStart(node: CompilerNode): number;
	end(node: CompilerNode): number;
	text(node: CompilerNode): string;
	parent(node: CompilerNode): CompilerNode | undefined;
	file(node: CompilerNode): CompilerNode;
	children(node: CompilerNode): readonly CompilerNode[];
	/** Optional streaming traversal for in-process Compiler backends. */
	forEachChild?<T>(
		node: CompilerNode,
		visit: (child: CompilerNode) => T | undefined | void,
	): T | undefined;
	/** Walk matching syntax kinds without allocating handles for other nodes. Return true to skip descendants. */
	visitNodes?(
		node: CompilerNode,
		kinds: readonly string[],
		visit: (node: CompilerNode) => boolean,
	): void;
	node(node: CompilerNode, field: CompilerNodeField): CompilerNode | undefined;
	nodes(node: CompilerNode, field: CompilerNodeListField): readonly CompilerNode[];
	value(node: CompilerNode, field: CompilerNodeValueField): string | number | boolean | undefined;
	decorators(node: CompilerNode): readonly CompilerNode[];
	modifiers(node: CompilerNode): readonly string[];
	jsDocTags(node: CompilerNode): readonly CompilerNode[];
	leadingComments(text: string, position: number): readonly { start: number; end: number }[];
	typeAt(node: CompilerNode, options?: { relaxed?: boolean }): CompilerType;
	typeFromTypeNode(node: CompilerNode): CompilerType;
	typeFromSpec(spec: CompilerTypeSpec): CompilerType;
	typeInfo(type: CompilerType): CompilerTypeInfo;
	typeText(type: CompilerType, format?: 'display' | 'expanded' | 'native'): string;
	constituents(type: CompilerType): readonly CompilerType[];
	typeArguments(type: CompilerType): readonly CompilerType[];
	constraint(type: CompilerType): CompilerType | undefined;
	nonNullable(type: CompilerType): CompilerType;
	properties(type: CompilerType): readonly CompilerSymbol[];
	property(type: CompilerType, name: string): CompilerSymbol | undefined;
	symbolAt(node: CompilerNode): CompilerSymbol | undefined;
	symbolInfo(symbol: CompilerSymbol): CompilerSymbolInfo;
	aliasedSymbol(symbol: CompilerSymbol): CompilerSymbol;
	/** The value declaration, when present, comes first (including merged class/interface symbols). */
	declarations(symbol: CompilerSymbol): readonly CompilerNode[];
	exports(symbol: CompilerSymbol): readonly CompilerSymbol[];
	typeOfSymbol(symbol: CompilerSymbol, location: CompilerNode): CompilerType;
	signatures(type: CompilerType, kind: 'call' | 'construct'): readonly CompilerSignature[];
	signatureAt(node: CompilerNode): CompilerSignature | undefined;
	signatureInfo(signature: CompilerSignature): CompilerSignatureInfo;
}
