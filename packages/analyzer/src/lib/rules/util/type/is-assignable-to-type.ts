import type {
	BindingComparisonOptions,
	CompilerType,
} from '../../../analyze/compiler-interface.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

export interface AssignabilityTypes {
	typeA: CompilerType;
	typeB: CompilerType;
}

export function isAssignableToType(
	{ typeA, typeB }: AssignabilityTypes,
	context: RuleModuleContext,
	options?: BindingComparisonOptions,
): boolean {
	return context.operation.isAssignableTo(typeB, typeA, {
		javascript: context.file.fileName.endsWith('.js'),
		...options,
	});
}
