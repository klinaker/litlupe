import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsDoc: Handles @ignore jsdoc tag', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		/**
		 * @element
	     */
		class MyElement extends HTMLElement {
		    /**
		     * @ignore
		     */
			myMethod () {
				/**
				 * @ignore
				 */
				this.dispatchEvent(new CustomEvent("my-event"));
			}

			/**
			 * @ignore
			 */
			foo = "bar";
		}
	 `);

	const { events, methods, members } = result.componentDefinitions[0].declaration!;

	expect(events.length).toBe(0);
	expect(members.length).toBe(0);
	expect(methods.length).toBe(0);
});
