import { onTestFinished } from 'vitest';

import type { AnalyzerOptions } from '../../analyze/types/analyzer-options.js';

import { analyzeText, type VirtualSourceFile } from '../../analyze/analyze-text.js';
import { createTypeScript6TextOperation } from '../../analyze/typescript6-compiler.js';
import { getCurrentTsModule } from './ts-test.js';

export function analyzeTextWithCurrentTsModule(
	inputFiles: VirtualSourceFile[] | VirtualSourceFile,
	options: AnalyzerOptions = {},
) {
	const operation = createTypeScript6TextOperation(inputFiles, getCurrentTsModule());
	onTestFinished(() => operation.close());
	return {
		...analyzeText(inputFiles, operation, options),
		operation,
		checker: operation.nativeChecker(),
		program: operation.nativeProgram(),
	};
}
