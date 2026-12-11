import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers custom elements with @element', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element my-element
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	expect(result.componentDefinitions.length).toBe(1);
	expect(result.componentDefinitions[0].tagName).toBe('my-element');
});

tsTest('jsdoc: Discovers custom elements with @element but without tag name', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	expect(result.componentDefinitions.length).toBe(1);
	expect(result.componentDefinitions[0].tagName).toBe('');
});

tsTest('jsdoc: Discovers custom elements with multiline @element', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element my-element
	 * \`This is a multiline element\`
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	expect(result.componentDefinitions.length).toBe(1);
	expect(result.componentDefinitions[0].tagName).toBe('my-element');
});
