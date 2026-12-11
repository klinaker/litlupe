import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers css parts with @csspart', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @csspart thumb - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { cssParts } = result.componentDefinitions[0].declaration!;

	expect(cssParts.length).toBe(1);
	expect(cssParts[0].name).toBe('thumb');
	expect(cssParts[0].jsDoc?.description).toBe('This is a comment');
});
