import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('LitElement: Discovers elements defined using @customElement decorator', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		@customElement("my-element")
		class MyElement extends HTMLElement {
		}
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});

let testName = 'LitElement: Discovers @customElement(stringConstant)';
tsTest(testName, () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		const str = 'string-constant';
		@customElement(str)
		class MyElement extends HTMLElement {
		}
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('string-constant');
});

testName = "LitElement: Doesn't discover @customElement(stringVariable)";
tsTest(testName, () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		function defineElem(str: string) {;
			@customElement(str)
			class MyElement extends HTMLElement {
			}
		}
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(0);
});
