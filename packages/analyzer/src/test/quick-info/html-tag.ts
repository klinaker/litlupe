import { expect, test } from 'vitest';

import type { HtmlAttr } from '../../lib/analyze/parse/parse-html-data/html-tag.js';

import { targetKindAndTypeText } from '../../lib/analyze/parse/parse-html-data/html-tag.js';
import { prepareAnalyzer } from '../helpers/analyze.js';

function makeAnyAttribute(typeHint?: string): HtmlAttr {
	return {
		kind: 'attribute',
		name: 'value',
		typeSpec: { kind: 'any' },
		declaration: typeHint == null ? undefined : ({ typeHint } as HtmlAttr['declaration']),
	};
}

test('Render type hints for any HTML targets', () => {
	expect(render(makeAnyAttribute('string'))).toBe('(attribute) value: string');
});

test('Omit type hints when any HTML targets have no declaration hint', () => {
	expect(render(makeAnyAttribute())).toBe('(attribute) value');
});

function render(target: HtmlAttr): string {
	const { context, sourceFile } = prepareAnalyzer('');
	return context.withOperation(sourceFile.fileName, () =>
		targetKindAndTypeText(target, { operation: context.operation }),
	);
}
