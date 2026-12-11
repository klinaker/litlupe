import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { assertHasMembers } from '../../helpers/util.js';

tsTest('Discovers global members on HTMLElement', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule(
		{
			fileName: 'test.d.ts',
			text: `
	declare global {
	  /**
	   * @attr anAttr
	   * @prop aProp
	   */
	  interface HTMLElement {
		"mdc-dialog-action": string;
		myProp: boolean;
	  }
	}
	 `,
		},
		{ config: { analyzeGlobalFeatures: true } },
	);

	const { globalFeatures } = result;

	assertHasMembers(
		globalFeatures?.members || [],
		[
			{
				kind: 'property',
				propName: 'mdc-dialog-action',
				type: () => ({ kind: 'STRING' }),
			},
			{
				kind: 'property',
				propName: 'myProp',
				type: () => ({ kind: 'BOOLEAN' }),
			},
			{
				kind: 'property',
				propName: 'aProp',
			},
			{
				kind: 'attribute',
				attrName: 'anAttr',
			},
		],
		operation,
	);
});

tsTest('Discovers global events on HTMLElementEventMap and HTMLElement', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(
		{
			fileName: 'test.d.ts',
			text: `
	declare global {
	  /**
	   * @fires update
	   */
	  interface HTMLElement {
	  }
	  interface HTMLElementEventMap {
        'change': CustomEvent;
       }
	}
	 `,
		},
		{ config: { analyzeGlobalFeatures: true } },
	);

	const { globalFeatures } = result;

	expect(globalFeatures?.events.length).toBe(2);
	expect(globalFeatures?.events[0].name).toBe('update');
	expect(globalFeatures?.events[1].name).toBe('change');
});
