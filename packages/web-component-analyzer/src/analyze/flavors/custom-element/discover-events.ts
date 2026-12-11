import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { ComponentEvent } from '../../types/features/component-event.js';

import { typeGetter } from '../../util/compiler-util.js';
import { getJsDoc } from '../../util/js-doc-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

const EVENT_NAMES = [
	'Event',
	'CustomEvent',
	'AnimationEvent',
	'ClipboardEvent',
	'DragEvent',
	'FocusEvent',
	'HashChangeEvent',
	'InputEvent',
	'KeyboardEvent',
	'MouseEvent',
	'PageTransitionEvent',
	'PopStateEvent',
	'ProgressEvent',
	'StorageEvent',
	'TouchEvent',
	'TransitionEvent',
	'UiEvent',
	'WheelEvent',
];

/**
 * Discovers events dispatched
 * @param node
 * @param context
 */
export function discoverEvents(
	node: CompilerNode,
	context: AnalyzerVisitContext,
): ComponentEvent[] | undefined {
	const { compiler } = context;

	// new CustomEvent("my-event");
	if (compiler.is(node, 'NewExpression')) {
		const { expression, arguments: args } = {
			expression: compiler.node(node, 'expression')!,
			arguments: compiler.nodes(node, 'arguments'),
		};

		if (EVENT_NAMES.includes(compiler.text(expression)) && args && args.length >= 1) {
			const arg = args[0];

			const eventName = resolveNodeValue(arg, { ...context, strict: true })?.value;

			if (typeof eventName === 'string') {
				// Either grab jsdoc from the new expression or from a possible call expression that its wrapped in
				const jsDoc =
					getJsDoc(expression, compiler) ||
					(compiler.is(compiler.parent(node)!, 'CallLikeExpression') &&
						getJsDoc(compiler.parent(compiler.parent(node)!)!, compiler)) ||
					(compiler.is(compiler.parent(node)!, 'ExpressionStatement') &&
						getJsDoc(compiler.parent(node)!, compiler)) ||
					undefined;

				return [
					{
						jsDoc,
						name: eventName,
						node: compiler.location(node),
						type: typeGetter(compiler.location(node)),
					},
				];
			}
		}
	}

	return undefined;
}
