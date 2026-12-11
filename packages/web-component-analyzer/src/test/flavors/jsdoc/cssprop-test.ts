import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers css properties with @cssprop', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @cssprop --this-is-a-css-prop  - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { cssProperties = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(cssProperties.length).toBe(1);
	expect(cssProperties[0].name).toBe('--this-is-a-css-prop');
	expect(cssProperties[0].jsDoc!.description).toBe('This is a comment');
});

tsTest('jsdoc: Discovers css properties with @cssproperty', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @cssproperty --this-is-a-css-prop  - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { cssProperties = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(cssProperties.length).toBe(1);
	expect(cssProperties[0].name).toBe('--this-is-a-css-prop');
	expect(cssProperties[0].jsDoc?.description).toBe('This is a comment');
});

tsTest('jsdoc: Discovers css properties with @cssproperty and default', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @cssproperty [--element-color=red] - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { cssProperties = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(cssProperties.length).toBe(1);
	expect(cssProperties[0].name).toBe('--element-color');
	expect(cssProperties[0].default).toBe('red');
	expect(cssProperties[0].jsDoc?.description).toBe('This is a comment');
});
