import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers slots with @slots', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @slot myslot - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { slots } = result.componentDefinitions[0].declaration!;

	expect(slots.length).toBe(1);
	expect(slots[0].name).toBe('myslot');
	expect(slots[0].jsDoc?.description).toBe('This is a comment');
});

tsTest('jsdoc: Discovers unnamed slots with @slots', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @slot - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { slots } = result.componentDefinitions[0].declaration!;

	expect(slots.length).toBe(1);
	expect(slots[0].name).toBe(undefined);
	expect(slots[0].jsDoc?.description).toBe('This is a comment');
});

tsTest('jsdoc: Discovers permitted tag names on @slot', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @slot {"div"|"span"} myslot1
	 * @slot {"li"} myslot2
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const {
		slots: [slot1, slot2],
	} = result.componentDefinitions[0].declaration!;

	expect(slot1.permittedTagNames!.length).toBe(2);
	expect(slot1.permittedTagNames).toEqual(['div', 'span']);

	expect(slot2.permittedTagNames!.length).toBe(1);
	expect(slot2.permittedTagNames).toEqual(['li']);
});
