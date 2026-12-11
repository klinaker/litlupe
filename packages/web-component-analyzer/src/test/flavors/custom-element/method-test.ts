import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('Correctly finds method declarations on a class', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	class MyElement extends HTMLElement {
		myMethod () {
		}
	}
	`);

	const { methods = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(methods.length).toBe(1);
	expect(methods[0].name).toBe('myMethod');
});

tsTest("Doesn't pick up method declarations not on class declaration", () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	class MyElement extends HTMLElement {
		myMethod () {
			lib.init({
			  fooMethod() {
			  }
			})
		}
	}
	`);

	const { methods = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(methods.length).toBe(1);
	expect(methods[0].name).toBe('myMethod');
});
