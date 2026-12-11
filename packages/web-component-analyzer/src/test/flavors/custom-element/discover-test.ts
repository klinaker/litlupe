import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { getAttributeNames } from '../../helpers/util.js';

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

tsTest('Discovers attributes declared by a static observedAttributes property', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class MyElement extends HTMLElement {
			static readonly observedAttributes = ["is-loading", "data-value"] as const;
		}

		customElements.define("my-element", MyElement);
	`);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};
	expect(getAttributeNames(members)).toEqual(['is-loading', 'data-value']);
});

tsTest('Resolves constant observedAttributes spreads but ignores dynamic values', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		const sharedAttributes = ["data-value"] as const;
		declare const dynamicAttribute: string;

		class MyElement extends HTMLElement {
			static readonly observedAttributes = ["is-loading", ...sharedAttributes, dynamicAttribute] as const;
		}

		customElements.define("my-element", MyElement);
	`);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};
	expect(getAttributeNames(members)).toEqual(['is-loading', 'data-value']);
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

tsTest("Doesn't crash when encountering component declaration nodes that can't be resolved", () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		customElements.define("my-element", MyElement);
	`);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
	expect(componentDefinitions[0].declaration).toBe(undefined);
});

tsTest('Discovers declaration in other file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			analyze: true,
			fileName: 'def.ts',
			text: `
				import {MyElement} from "./decl";
				customElements.define("my-element", MyElement);
			`,
		},
		{
			fileName: 'decl.ts',
			text: `
				/**
				 * hello
				 */
				export class MyElement extends HTMLElement {
				}
			`,
		},
	]);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
	expect(componentDefinitions[0].declaration?.jsDoc?.description).toBe('hello');
});

tsTest('Correctly discovers multiple declarations', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.d.ts',
		text: `
			interface MyElement extends HTMLElement {
			}
			var MyElement: {
				prototype: MyElement;
				new (): MyElement;
			};
			customElements.define("my-element", MyElement);
		`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
	expect(
		componentDefinitions[0].declaration?.members?.some((m) => m.propName === 'prototype'),
	).toBe(false);
	expect(componentDefinitions[0].declaration?.methods?.some((m) => m.name === 'new')).toBe(false);
});

tsTest('Discovers elements using typescript >=4.3 syntax', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
		class BaseElement extends HTMLElement {
			connectedCallback() {
				console.log(808);
			}
		}

		class MyElement extends BaseElement {
			override connectedCallback() {
				super.connectedCallback();
			}
		}

		customElements.define("my-element", MyElement);
	`);

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});
