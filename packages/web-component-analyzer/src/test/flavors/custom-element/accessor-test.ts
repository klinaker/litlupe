import type { SimpleType } from 'ts-simple-type';

import { typeToString } from 'ts-simple-type';
import { expect } from 'vitest';

import type { AnalyzerResult } from '../../../analyze/types/analyzer-result.js';
import type { TypeScript6CompilerOperation } from '../../../analyze/typescript6-compiler.js';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

function assertSelectedType(result: AnalyzerResult, operation: TypeScript6CompilerOperation) {
	const { members = [] } = result.componentDefinitions[0]?.declaration || {};
	const selected = members.find(
		(member) => member.kind === 'property' && member.propName === 'selected',
	);

	expect(selected?.kind).toBe('property');
	expect(selected?.propName).toBe('selected');
	expect(selected?.modifiers?.has('readonly') ?? false).toBe(false);
	expect(
		typeToString(
			operation.nativeSimpleType(selected!.type!(operation)) as SimpleType,
			operation.nativeChecker(),
		),
	).toBe('string | HTMLElement');
}

tsTest('Getter-first accessor pairs preserve the setter parameter type', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		includeLib: true,
		fileName: 'test.ts',
		text: `
		/** @element */
		class Tabs extends HTMLElement {
			get selected(): HTMLElement {
				return this;
			}

			set selected(value: HTMLElement | string) {}
		}
		`,
	});

	assertSelectedType(result, operation);
});

tsTest('Setter-first accessor pairs preserve the setter parameter type', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		includeLib: true,
		fileName: 'test.ts',
		text: `
		/** @element */
		class Tabs extends HTMLElement {
			set selected(value: HTMLElement | string) {}

			get selected(): HTMLElement {
				return this;
			}
		}
		`,
	});

	assertSelectedType(result, operation);
});
