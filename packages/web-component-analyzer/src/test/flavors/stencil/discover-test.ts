import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('Discovers elements defined using customElements.define', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class MyElement extends HTMLElement {
		}

		customElements.define("my-element", MyElement);
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});

tsTest('Discovers elements defined using window.customElements.define', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class MyElement extends HTMLElement {
		}

		window.customElements.define("my-element", MyElement);
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});

tsTest('Discovers only one element defined using multiple customElements.define', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class MyElement extends HTMLElement {
		}

		customElements.define("my-element", MyElement);
		customElements.define("my-element", MyElement);
		customElements.define("my-element", MyElement);
		customElements.define("my-element", MyElement);
		customElements.define("my-element", MyElement);
		declare global {
		  interface HTMLElementTagNameMap {
			"my-element": MyElement;
		  }
		}
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});

tsTest('Does not discover elements defined using custom define function', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		function define (tagName: string, elem: any) {}

		class MyElement extends HTMLElement {
		}

		define("my-element", MyElement);
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(0);
});

tsTest('Discovers elements defined using customElements.define without string literal', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class MyElement extends HTMLElement {
			static get tag() {
				return "my-element";
	        }
		}

		customElements.define(MyElement.tag, MyElement);
	 `);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});
