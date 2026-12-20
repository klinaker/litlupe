import type { CompilerType, LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttrAssignment } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { htmlType } from '../../../analyze/util/html-type.js';
import { getDirective } from '../directive/get-directive.js';
import { bindingTarget } from './binding-target.js';
import { inferTypeFromAssignment } from './infer-type-from-assignment.js';
import { resolveGenericComponentType } from './resolve-generic-component-type.js';

export interface BindingTypes {
	typeA: CompilerType;
	typeB: CompilerType;
	unsupportedInference?: string;
}

const caches = new WeakMap<LitCompilerOperation, WeakMap<HtmlNodeAttrAssignment, BindingTypes>>();

export function extractBindingTypes(
	assignment: HtmlNodeAttrAssignment,
	context: RuleModuleContext,
): BindingTypes {
	const operation = context.operation;
	let cache = caches.get(operation);
	if (cache == null) {
		caches.set(operation, (cache = new WeakMap()));
	}
	const cached = cache.get(assignment);
	if (cached != null) {
		return cached;
	}
	const { target, tag } = bindingTarget(assignment.htmlAttr, context);
	const inferred =
		target == null ? undefined : resolveGenericComponentType(assignment, target, context, tag);
	const typeA =
		inferred?.type ??
		(target == null ? operation.typeFromSpec({ kind: 'any' }) : htmlType(target, operation));
	const directive = getDirective(assignment, context);
	const typeB = operation.withoutSymbols(
		directive?.actualType?.() ?? inferTypeFromAssignment(assignment, operation),
	);
	const result = { typeA, typeB, unsupportedInference: inferred?.unsupported };
	cache.set(assignment, result);
	return result;
}
