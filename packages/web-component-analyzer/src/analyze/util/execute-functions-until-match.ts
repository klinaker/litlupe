import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';

/**
 * Executes functions in a function map until some function returns a non-undefined value.
 * @param functionMaps
 * @param keys
 * @param arg
 * @param context
 */
export function executeFunctionsUntilMatch<
	T extends Partial<Record<K, any>>,
	K extends keyof T,
	ReturnValue extends ReturnType<NonNullable<T[K]>>,
	ArgType,
>(
	functionMaps: T[],
	keys: K | K[],
	arg: ArgType,
	context: AnalyzerVisitContext,
): { value: NonNullable<ReturnValue>; shouldContinue?: boolean } | undefined {
	keys = Array.isArray(keys) ? keys : [keys];
	let shouldContinue = false;
	const visitContext: AnalyzerVisitContext = {
		...context,
		emitContinue() {
			shouldContinue = true;
		},
	};

	for (const key of keys) {
		// Loop through each function
		for (const functionMap of functionMaps) {
			const func = functionMap[key];

			if (func == null) {
				continue;
			}

			// Save a "continue" flag if necessary
			shouldContinue = false;
			const result = func(arg, visitContext);

			// Return a result if not undefined
			if (result != null) {
				return { value: result as NonNullable<ReturnValue>, shouldContinue };
			}
		}
	}

	return undefined;
}
