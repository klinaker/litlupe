import type { ComponentDeclaration, ComponentDefinition } from '@litlupe/web-component-analyzer';

import { visitAllHeritageClauses } from '@litlupe/web-component-analyzer';

export function getDeclarationsInFile(
	definition: ComponentDefinition,
	sourceFile: { fileName: string },
): ComponentDeclaration[] {
	const declarations = new Set<ComponentDeclaration>();
	emitDeclarationsInFile(definition, sourceFile, (decl) => declarations.add(decl));
	return Array.from(declarations);
}

function emitDeclarationsInFile(
	definition: ComponentDefinition,
	sourceFile: { fileName: string },
	emit: (decl: ComponentDeclaration) => unknown,
): void {
	const declaration = definition.declaration;

	if (declaration == null) {
		return;
	}

	if (declaration.sourceFile.fileName === sourceFile.fileName) {
		if (emit(declaration) === false) {
			return;
		}
	}

	visitAllHeritageClauses(declaration, (clause) => {
		if (clause.declaration && clause.declaration.sourceFile.fileName === sourceFile.fileName) {
			if (emit(clause.declaration) === false) {
				return;
			}
		}
	});
}
