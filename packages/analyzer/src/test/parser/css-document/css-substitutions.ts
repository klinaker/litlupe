import { expect } from 'vitest';

import { CssDocument } from '../../../lib/analyze/parse/document/text-document/css-document/css-document.js';
import { VirtualAstCssDocument } from '../../../lib/analyze/parse/document/virtual-document/virtual-css-document.js';
import { findTaggedTemplates } from '../../../lib/analyze/parse/tagged-template/find-tagged-templates.js';
import { prepareAnalyzer } from '../../helpers/analyze.js';
import { tsTest } from '../../helpers/ts-test.js';

function createCssDocument(testFile: string) {
	const { sourceFile, context } = prepareAnalyzer(testFile);
	return context.compiler.withOperation((operation) => {
		const taggedTemplates = findTaggedTemplates(
			operation.sourceFile(sourceFile.fileName)!,
			['css'],
			operation,
		);
		return new CssDocument(new VirtualAstCssDocument(taggedTemplates[0], operation));
	});
}

function isTemplateText(text: string, testFile: string) {
	expect(text).toBe(createCssDocument(testFile).virtualDocument.text);
}

tsTest('Substitute for template followed by percent', () => {
	isTemplateText(
		'{ div { transform-origin: 0000% 0000%; } }',
		'css`{ div { transform-origin: ${x}% ${y}%; } }`',
	);
});

tsTest('Substitute for template last in css list', () => {
	isTemplateText(
		'{ div { border: 2px solid ________; } }',
		'css`{ div { border: 2px solid ${COLOR}; } }`',
	);
});

tsTest('Substitute for template first in css list', () => {
	isTemplateText(
		'{ div { border: ________ solid #ffffff; } }',
		'css`{ div { border: ${WIDTH} solid #ffffff; } }`',
	);
});

tsTest('Substitute for template middle in css list', () => {
	isTemplateText(
		'{ div { border: 2px ________ #ffffff; } }',
		'css`{ div { border: 2px ${STYLE} #ffffff; } }`',
	);
});

tsTest('Substitute for template css key-value pair', () => {
	isTemplateText(
		'{ div { $_:_______________________; } }',
		"css`{ div { ${unsafeCSS('color: red')}; } }`",
	);
});

tsTest('Substitute for template css value only', () => {
	isTemplateText(
		'{ div { color: ___________________; } }',
		"css`{ div { color: ${unsafeCSS('red')}; } }`",
	);
});

tsTest('Substitute for template css key only', () => {
	isTemplateText(
		'{ div { $____________________: red; } }',
		"css`{ div { ${unsafeCSS('color')}: red; } }`",
	);
});
