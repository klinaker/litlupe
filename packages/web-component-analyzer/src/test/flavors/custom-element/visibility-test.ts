import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { assertHasMembers } from '../../helpers/util.js';

tsTest('Handle Typescript visibility modifiers', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	class MyElement extends HTMLElement {
		private myProp1;
		protected myProp2;
	}
`);

	const members = result.componentDefinitions[0]?.declaration?.members || [];

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: 'myProp1',
				visibility: 'private',
			},
			{
				kind: 'property',
				propName: 'myProp2',
				visibility: 'protected',
			},
		],
		operation,
	);
});

tsTest("Handle visibility for private '_' prefixed names", () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	class MyElement extends HTMLElement {
		_myProp = 123;
		_myMethod () {
		}
	}
`);

	const { members = [], methods: [method] = [] } =
		result.componentDefinitions[0]?.declaration || {};

	expect(method.name).toBe('_myMethod');
	expect(method.visibility).toBe('private');

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: '_myProp',
				visibility: 'private',
			},
		],
		operation,
	);
});

tsTest("Handle visibility for private '#' prefixed names", () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 */
	class MyElement extends HTMLElement {
		#myProp = 123;
		#myMethod () {
		}
	}
`);

	const { members = [], methods: [method] = [] } =
		result.componentDefinitions[0]?.declaration || {};

	expect(method.name).toBe('#myMethod');
	expect(method.visibility).toBe('private');

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: '#myProp',
				visibility: 'private',
			},
		],
		operation,
	);
});
