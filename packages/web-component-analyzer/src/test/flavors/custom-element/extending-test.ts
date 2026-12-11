import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { getComponentProp } from '../../helpers/util.js';

tsTest('Correctly extends interface with interface from different file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			fileName: 'base.ts',
			analyze: false,
			text: `
export interface Checked {
  checked: boolean;
}`,
		},
		{
			fileName: 'main.ts',
			text: `
import {Checked} from "./base";

interface CheckableElement extends HTMLElement, Checked {
}

declare global {
  interface HTMLElementTagNameMap {
    "checkable-element": CheckableElement;
  }
}`,
		},
	]);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(1).toBe(members.length);
	expect(getComponentProp(members, 'checked')).toBeTruthy();
});

tsTest('Correctly extends interface with interface+value from different file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			fileName: 'base.ts',
			analyze: false,
			text: `
interface Checked {
  checked: boolean;
}
declare const Checked: Checked;
export {Checked};
`,
		},
		{
			fileName: 'main.ts',
			text: `
import {Checked} from "./base";

interface CheckableElement extends HTMLElement, Checked {
}

declare global {
  interface HTMLElementTagNameMap {
    "checkable-element-with-value": CheckableElement;
  }
}`,
		},
	]);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(1).toBe(members.length);
	expect(getComponentProp(members, 'checked')).toBeTruthy();
});

tsTest('Correctly extends class with class from different file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			fileName: 'base.ts',
			analyze: false,
			text: `
export class Checked {
  checked: boolean;
}`,
		},
		{
			fileName: 'main.ts',
			text: `
import {Checked} from "./base";

class CheckableElement extends Checked {
}

declare global {
  interface HTMLElementTagNameMap {
    "checkable-element": CheckableElement;
  }
}`,
		},
	]);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(1).toBe(members.length);
	expect(getComponentProp(members, 'checked')).toBeTruthy();
});

tsTest('Correctly extends interface with interface from same file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			fileName: 'main.ts',
			text: `
interface Checked {
	checked: boolean;
}

interface CheckableElement extends HTMLElement, Checked {
}

declare global {
  interface HTMLElementTagNameMap {
    "checkable-element": CheckableElement;
  }
}`,
		},
	]);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(1).toBe(members.length);
	expect(getComponentProp(members, 'checked')).toBeTruthy();
});

tsTest('Correctly extends class with class from same file', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule([
		{
			fileName: 'main.ts',
			text: `
class Checked {
	checked: boolean;
}

class CheckableElement extends HTMLElement, Checked {
}

declare global {
  interface HTMLElementTagNameMap {
    "checkable-element": CheckableElement;
  }
}`,
		},
	]);

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	expect(1).toBe(members.length);
	expect(getComponentProp(members, 'checked')).toBeTruthy();
});
