import type {
	CompilerNode,
	CompilerLocation,
	LitCompilerOperation,
} from '../../compiler-interface.js';

interface ImportFile {
	fileName: string;
	isExternalLibrary: boolean;
	facade: boolean;
}

export type DirectImportCache = Map<
	string,
	{ text: string; specifiers: CompilerLocation[]; imports?: ImportFile[]; info?: ImportFile }
>;

interface VisitDependenciesContext {
	directImportCache: DirectImportCache;
	cacheResolutions?: boolean;
	operation: LitCompilerOperation;
	emitIndirectImport(fileName: string): boolean;
	depth?: number;
	maxExternalDepth?: number;
	maxInternalDepth?: number;
}

export function visitIndirectImportsFromSourceFile(
	file: CompilerNode,
	context: VisitDependenciesContext,
): void {
	const { operation } = context;
	const info = operation.fileInfo(file);
	const visitImport = (info: ImportFile, depth: number): void => {
		if (!context.emitIndirectImport(info.fileName)) {
			return;
		}
		if (
			depth >=
			(info.isExternalLibrary
				? (context.maxExternalDepth ?? Infinity)
				: (context.maxInternalDepth ?? Infinity))
		) {
			return;
		}
		let imports = context.cacheResolutions
			? context.directImportCache.get(info.fileName)?.imports
			: undefined;
		if (imports == null) {
			const source = operation.sourceFile(info.fileName);
			if (source == null) {
				return;
			}
			imports = directImports(source, operation, context.directImportCache);
		}
		for (const imported of imports) {
			const nextDepth =
				(!info.isExternalLibrary && imported.isExternalLibrary ? 1 : depth + 1) -
				(imported.facade ? 1 : 0);
			visitImport(imported, nextDepth);
		}
	};
	visitImport(
		{ fileName: info.fileName, isExternalLibrary: info.isExternalLibrary, facade: false },
		context.depth ?? 0,
	);
}

/** Classify a static import or re-export, including inline type specifiers. */
export function isTypeOnlyDependency(node: CompilerNode, op: LitCompilerOperation): boolean {
	const clause = op.node(node, 'importClause');
	if (op.value(clause ?? node, 'isTypeOnly')) {
		return true;
	}
	if (clause && op.node(clause, 'name')) {
		return false; // A default import can accompany type-only named bindings.
	}
	const bindings = clause
		? op.node(clause, 'namedBindings')
		: op.children(node).find((child) => op.is(child, 'NamedExports'));
	if (!bindings) {
		return false;
	}
	const elements = op.nodes(bindings, 'elements');
	// With verbatim emit, `import { type X }` leaves `import {} from ...`.
	return (
		elements.length > 0 &&
		elements.every((element) => op.value(element, 'isTypeOnly')) &&
		!op.usesVerbatimModuleSyntax?.()
	);
}

function directImports(
	file: CompilerNode,
	operation: LitCompilerOperation,
	cache: DirectImportCache,
): ImportFile[] {
	const info = operation.fileInfo(file);
	let entry = cache.get(info.fileName);
	if (entry?.text !== info.text) {
		const specifiers: CompilerLocation[] = [];
		const visit = (node: CompilerNode): boolean => {
			let specifier: CompilerNode | undefined;
			if (operation.is(node, 'ImportDeclaration') || operation.is(node, 'ExportDeclaration')) {
				if (isTypeOnlyDependency(node, operation)) {
					return true;
				}
				const parent = operation.parent(node);
				if (parent != null && operation.is(parent, 'SourceFile')) {
					specifier = operation.node(node, 'moduleSpecifier');
				}
			} else if (operation.is(node, 'CallExpression')) {
				const expression = operation.node(node, 'expression')!;
				if (operation.is(expression, 'ImportKeyword')) {
					specifier = operation.nodes(node, 'arguments')[0];
				}
			}
			if (specifier != null && operation.is(specifier, 'StringLiteralLike')) {
				specifiers.push(operation.location(specifier));
			}
			return false;
		};
		if (operation.visitNodes != null) {
			operation.visitNodes(
				file,
				['ImportDeclaration', 'ExportDeclaration', 'CallExpression'],
				visit,
			);
		} else {
			const walk = (node: CompilerNode): void => {
				if (visit(node)) {
					return;
				}
				for (const child of operation.children(node)) {
					walk(child);
				}
			};
			walk(file);
		}
		entry = { text: info.text, specifiers };
		cache.set(info.fileName, entry);
	}
	const result = new Map<string, ImportFile>();
	for (const location of entry.specifiers) {
		const specifier = operation.nodeAt(location);
		const imported = specifier == null ? undefined : operation.resolveModule(specifier);
		if (imported != null) {
			const importedInfo = operation.fileInfo(imported);
			const cached = cache.get(importedInfo.fileName);
			const importedFile =
				cached?.text === importedInfo.text && cached.info != null
					? cached.info
					: {
							fileName: importedInfo.fileName,
							isExternalLibrary: importedInfo.isExternalLibrary,
							facade: isFacadeModule(imported, operation),
						};
			result.set(importedInfo.fileName, importedFile);
		}
	}
	entry.info = {
		fileName: info.fileName,
		isExternalLibrary: info.isExternalLibrary,
		facade: isFacadeModule(file, operation),
	};
	entry.imports = Array.from(result.values());
	return entry.imports;
}

export function isFacadeModule(file: CompilerNode, operation: LitCompilerOperation): boolean {
	return operation
		.nodes(file, 'statements')
		.every(
			(node) => operation.is(node, 'ImportDeclaration') || operation.is(node, 'ExportDeclaration'),
		);
}
