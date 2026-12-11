import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { getComponentProp } from '../../helpers/util.js';

tsTest('jsDoc: Handles visibility modifier on internal event', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		/**
		 * @element
	     */
		class MyElement extends HTMLElement {
			myMethod () {
				/**
				 * @private
				 */
				this.dispatchEvent(new CustomEvent("my-event"));
			}
		}
	 `);

	const {
		events: [event],
	} = result.componentDefinitions[0].declaration!;

	expect(event).toBeTruthy();
	expect(event.visibility).toBe('private');
});

tsTest('jsDoc: Handles visibility modifier on constructor assignment', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.js',
		text: `
		/**
		 * @element
	     */
		class MyElement extends HTMLElement {
			constructor () {
				super();
				/**
				 * @protected
			     */
				this.foo = "bar";
			}
		}
	 `,
	});

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	const member = getComponentProp(members, 'foo');

	expect(member).toBeTruthy();
	expect(member!.visibility).toBe('protected');
});
