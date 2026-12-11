import { inspect } from 'util';
import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Correctly discovers the description in the jsdoc', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * layout to full document height as follows:
	 * \`\`\`
	 * \\@media screen {
	 *   html, body {
	 *     height: 100%;
	 *   }
	 * }
	 * \`\`\`
	 * This is an example
	 * @element
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const declaration = result.componentDefinitions[0].declaration!;

	const description = declaration.jsDoc?.description ?? '';
	const allowed = new Set<string>([
		`layout to full document height as follows:
\`\`\`
@media screen {
  html, body {
    height: 100%;
  }
}
\`\`\`
This is an example`,
		`layout to full document height as follows:
\`\`\`
@media screen {
   html, body {
     height: 100%;
   }
}
\`\`\`
This is an example`,
	]);
	expect(
		allowed.has(description),
		`Expected ${inspect(description)} to be one of ${inspect(allowed)}`,
	).toBe(true);
});
