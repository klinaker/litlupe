import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';
import { assertHasMembers } from '../../helpers/util.js';

tsTest('Discovers elements defined JSX.IntrinsicElements', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'test.d.ts',
		text: `
	declare namespace JSX {
	  interface IntrinsicElements {
		"my-element": { bar?: boolean }
	  }
	}
	 `,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');

	const { members } = componentDefinitions[0].declaration!;

	assertHasMembers(
		members,
		[
			{
				kind: 'property',
				propName: 'bar',
				attrName: undefined,
				jsDoc: undefined,
				type: () => ({ kind: 'BOOLEAN' }),
				reflect: undefined,
				deprecated: undefined,
				required: undefined,
				typeHint: undefined,
			},
		],
		operation,
	);
});
