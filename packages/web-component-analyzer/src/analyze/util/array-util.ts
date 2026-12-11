/**
 * Filters an array, returning only defined items.
 */
export function arrayDefined<T>(array: (T | undefined)[]): T[] {
	return array.filter((item): item is T => item !== undefined);
}
