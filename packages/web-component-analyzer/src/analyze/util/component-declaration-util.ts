import type {
	ComponentDeclaration,
	ComponentHeritageClause,
} from '../types/component-declaration.js';

/**
 * A helper function that makes it possible to visit all heritage clauses in the inheritance chain.
 * @param declaration
 * @param emit
 */
export function visitAllHeritageClauses(
	declaration: ComponentDeclaration,
	emit: (clause: ComponentHeritageClause) => void,
): void {
	for (const clause of declaration.heritageClauses) {
		emit(clause);
		if (clause.declaration != null) {
			visitAllHeritageClauses(clause.declaration, emit);
		}
	}
}
