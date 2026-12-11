import type {
	CompilerNode,
	CompilerType,
	LitCompilerOperation,
} from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttrAssignment } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { HtmlNodeAttrAssignmentKind } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import { HtmlNodeAttrKind } from '../../../analyze/types/html-node/html-node-attr-types.js';
import { lazy } from '../../../analyze/util/general-util.js';

type BuiltInDirectiveKind =
	| 'ifDefined'
	| 'guard'
	| 'classMap'
	| 'styleMap'
	| 'unsafeHTML'
	| 'cache'
	| 'repeat'
	| 'live'
	| 'templateContent'
	| 'unsafeSVG'
	| 'asyncReplace'
	| 'asyncAppend'
	| 'nothing';

interface UserDefinedDirectiveKind {
	name: string;
}

interface Directive {
	kind: BuiltInDirectiveKind | UserDefinedDirectiveKind;
	actualType?: () => CompilerType | undefined;
	args: readonly CompilerNode[];
}

const caches = new WeakMap<
	LitCompilerOperation,
	WeakMap<HtmlNodeAttrAssignment, Directive | undefined>
>();

export function getDirective(
	assignment: HtmlNodeAttrAssignment,
	context: RuleModuleContext,
): Directive | undefined {
	let cache = caches.get(context.operation);
	if (cache == null) {
		caches.set(context.operation, (cache = new WeakMap()));
	}
	if (cache.has(assignment)) {
		return cache.get(assignment);
	}
	const start = context.recordTiming == null ? 0 : performance.now();
	try {
		const result = resolveDirective(assignment, context);
		cache.set(assignment, result);
		return result;
	} finally {
		context.recordTiming?.('directive', performance.now() - start);
	}
}

function resolveDirective(
	assignment: HtmlNodeAttrAssignment,
	{ operation }: RuleModuleContext,
): Directive | undefined {
	if (assignment.kind !== HtmlNodeAttrAssignmentKind.EXPRESSION) {
		return;
	}
	const expression = operation.nodeAt(assignment.expression)!;
	if (operation.is(expression, 'ArrowFunction') || operation.is(expression, 'FunctionExpression')) {
		return;
	}
	const type = lazy(() => operation.typeAt(expression));
	if (
		assignment.htmlAttr.kind !== HtmlNodeAttrKind.EVENT_LISTENER &&
		operation.containsNothing(type())
	) {
		return {
			kind: 'nothing',
			args: [],
			actualType: () =>
				operation.constituents(type()).length === 0
					? operation.typeFromSpec({ kind: 'any' })
					: operation.withoutNothing(type()),
		};
	}
	if (!operation.is(expression, 'CallExpression')) {
		return;
	}
	const name = operation.text(operation.node(expression, 'expression')!);
	const args = operation.nodes(expression, 'arguments');
	switch (name) {
		case 'ifDefined':
			return {
				kind: name,
				args,
				actualType: lazy(() => {
					if (!args.length) {
						return;
					}
					const argument = operation.typeAt(args[0]);
					return operation.isDirective(type(), 1)
						? operation.withoutUndefined(argument)
						: operation.nonNullable(argument);
				}),
			};
		case 'live':
			return {
				kind: name,
				args,
				actualType: lazy(() => (args.length ? operation.typeAt(args[0]) : undefined)),
			};
		case 'guard':
			return {
				kind: name,
				args,
				actualType: lazy(() => {
					if (args.length < 2) {
						return;
					}
					const signature = operation.signatures(operation.typeAt(args[1]), 'call')[0];
					return signature == null ? undefined : operation.signatureInfo(signature).returnType;
				}),
			};
		case 'classMap':
		case 'styleMap':
			return { kind: name, args, actualType: () => operation.typeFromSpec({ kind: 'string' }) };
		case 'unsafeHTML':
		case 'unsafeSVG':
		case 'cache':
		case 'repeat':
		case 'templateContent':
		case 'asyncReplace':
		case 'asyncAppend':
			return { kind: name, args };
		default: {
			if (!operation.isDirective(type())) {
				return;
			}
			const value = operation.directiveValue(type());
			return { kind: { name }, args, actualType: value == null ? undefined : () => value };
		}
	}
}
