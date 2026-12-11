import { expect } from 'vitest';

import { DefaultLitLupeContext } from '../../lib/analyze/default-litlupe-context.js';
import { makeConfig } from '../../lib/analyze/litlupe-config.js';
import { LitLupe } from '../../lib/analyze/litlupe.js';
import { prepareAnalyzer } from '../helpers/analyze.js';
import { tsTest, getCurrentTsModule } from '../helpers/ts-test.js';

tsTest(
	'Standalone cancellation during discovery and validation can be retried without losing diagnostics',
	() => {
		const ts = getCurrentTsModule();
		const {
			program,
			sourceFile,
			context: preparedContext,
		} = prepareAnalyzer(`
 class ElementOne extends HTMLElement { value = "one"; }
 customElements.define("x-one", ElementOne);
 html\`<x-one .value=\${123}></x-one><input .value=\${123}>\`;
 `);
		const create = (isCancellationRequested: () => boolean) => {
			const context = new DefaultLitLupeContext({
				ts,
				compiler: preparedContext.compiler,
				getProgram: () => program,
				isCancellationRequested,
			});
			context.updateConfig(makeConfig({ strict: true }));
			return new LitLupe(context);
		};
		const expected = create(() => false).getDiagnosticsInFile(sourceFile.fileName);
		expect(expected.length > 0).toBe(true);
		for (const threshold of [2, 10, 30, 100]) {
			let checks = 0;
			let cancel = true;
			const analyzer = create(() => cancel && ++checks >= threshold);
			expect(() => analyzer.getDiagnosticsInFile(sourceFile.fileName)).toThrow();
			cancel = false;
			const actual = analyzer.getDiagnosticsInFile(sourceFile.fileName);
			expect(actual.map((d) => [d.source, d.message, d.location])).toEqual(
				expected.map((d) => [d.source, d.message, d.location]),
			);
		}
	},
);
