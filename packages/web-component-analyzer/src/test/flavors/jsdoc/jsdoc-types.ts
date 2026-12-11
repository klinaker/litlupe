import { expect, test } from 'vitest';

import { parseJsDocTypeSpec } from '../../../analyze/util/js-doc-util.js';

test('Parse required and union', () => {
	expect(parseJsDocTypeSpec('!Array|undefined')).toEqual({
		kind: 'union',
		types: [{ kind: 'array', element: { kind: 'any' } }, { kind: 'undefined' }],
	});
});
