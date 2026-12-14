import type { LitHtmlAttributeModifier } from '../constants.js';

/**
 * Parses an attribute name returning a name and eg. a modifier.
 * Examples:
 *  - ?disabled="..."
 *  - .myProp="..."
 *  - @click="..."
 * @param attributeName
 */
export function parseLitAttrName(attributeName: string): {
	name: string;
	modifier?: LitHtmlAttributeModifier;
} {
	const [, modifier, name] = attributeName.match(/^([.?@])?(.*)/) || ['', '', ''];
	return { name, modifier: modifier as LitHtmlAttributeModifier };
}

export function lazy<T extends (...args: unknown[]) => unknown>(func: T): T {
	let called = false;
	let value: any;
	return ((...args: any[]) => {
		if (called) {
			return value;
		}
		called = true;
		value = func(...args);
		return value;
	}) as unknown as T;
}
