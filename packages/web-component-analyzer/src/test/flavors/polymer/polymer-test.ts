import { isAssignableToSimpleTypeKind } from 'ts-simple-type';
import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { getComponentProp } from '../../helpers/util.js';

tsTest('Polymer components are correctly picked up', () => {
	const {
		operation,
		results: [result],
		checker,
	} = analyzeTextWithCurrentTsModule(`
		class XCustom extends PolymerElement {
			static get properties() {
				return {
					user: String,
					isHappy: Boolean,
					count: {
						type: Number,
						readOnly: true,
						notify: true,
						value: 10
					}
				}
			}
		}

		customElements.define('x-custom', XCustom);
	 `);

	const { members } = result.componentDefinitions[0].declaration!;

	expect(members.length).toBe(3);

	const userProp = getComponentProp(members, 'user');
	expect(userProp).toBeTruthy();
	expect(
		isAssignableToSimpleTypeKind(
			operation.nativeSimpleType(userProp!.type!(operation)),
			'STRING',
			checker,
		),
	).toBeTruthy();
	expect(userProp!.attrName).toBe('user');

	const isHappyProp = getComponentProp(members, 'isHappy');
	expect(isHappyProp).toBeTruthy();
	expect(
		isAssignableToSimpleTypeKind(
			operation.nativeSimpleType(isHappyProp!.type!(operation)),
			'BOOLEAN',
			checker,
		),
	).toBeTruthy();
	expect(isHappyProp!.attrName).toBe('is-happy');

	const countProp = getComponentProp(members, 'count');
	expect(countProp).toBeTruthy();
	expect(
		isAssignableToSimpleTypeKind(
			operation.nativeSimpleType(countProp!.type!(operation)),
			'NUMBER',
			checker,
		),
	).toBeTruthy();
	expect(countProp!.attrName).toBe('count');
	expect(countProp!.default).toBe(10);
});
