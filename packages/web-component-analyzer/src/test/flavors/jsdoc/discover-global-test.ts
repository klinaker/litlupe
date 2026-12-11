import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers global features on HTMLElement', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(
		{
			fileName: 'test.d.ts',
			text: `
	declare global {
	  /**
	   * @fires my-event
	   * @csspart my-part
	   */
	  interface HTMLElement {
	  }
	}
	 `,
		},
		{ config: { analyzeGlobalFeatures: true } },
	);

	const { globalFeatures } = result;

	expect(globalFeatures?.cssParts[0]?.name).toBe('my-part');
	expect(globalFeatures?.events[0]?.name).toBe('my-event');
});
