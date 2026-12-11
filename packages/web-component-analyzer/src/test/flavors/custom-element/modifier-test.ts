import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { assertHasMembers } from '../../helpers/util.js';

tsTest('Readonly modifier is found', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.js',
		text: `
		/**
		 * @element
		 */
		class MyElement extends HTMLElement {
			readonly myProp: string;
		}
	 `,
	});

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: 'myProp',
				modifiers: new Set(['readonly']),
			},
		],
		operation,
	);
});

tsTest('Getter have readonly modifier', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.js',
		text: `
		/**
		 * @element
		 */
		class MyElement extends HTMLElement {
			get myProp() {
				return "foo";
			}
		}
	 `,
	});

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: 'myProp',
				modifiers: new Set(['readonly']),
			},
		],
		operation,
	);
});

tsTest('Getter and setter become one property without readonly modifier', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.js',
		text: `
		/**
		 * @element
		 */
		class MyElement extends HTMLElement {
			get myProp() {
				return "foo";
			}
		}
	 `,
	});

	const { members = [] } = result.componentDefinitions[0]?.declaration || {};

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: 'myProp',
				modifiers: new Set(),
				type: () => ({ kind: 'STRING' }),
			},
		],
		operation,
	);
});
