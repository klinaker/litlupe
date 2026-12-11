import type { CompilerOperation, CompilerType } from '../compiler-interface.js';

export function getLibTypeWithName(
	name: string,
	{ compiler }: { compiler: CompilerOperation },
): CompilerType | undefined {
	const file = compiler
		.sourceFiles()
		.find((file) => compiler.fileInfo(file).fileName.endsWith('lib.dom.d.ts'));
	if (file == null) {
		return undefined;
	}
	const declaration = compiler
		.nodes(file, 'statements')
		.find(
			(node) =>
				compiler.is(node, 'InterfaceDeclaration') &&
				compiler.value(compiler.node(node, 'name')!, 'text') === name,
		);
	return declaration == null ? undefined : compiler.typeAt(declaration);
}
