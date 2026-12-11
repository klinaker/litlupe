import type { CompilerLocation, CompilerOperation } from './compiler-interface.js';
import type { AnalyzerOptions } from './types/analyzer-options.js';
import type { AnalyzerResult } from './types/analyzer-result.js';

import { analyzeSourceFile } from './analyze-source-file.js';

export interface IVirtualSourceFile {
	fileName: string;
	text?: string;
	analyze?: boolean;
	includeLib?: boolean;
}

export type VirtualSourceFile = IVirtualSourceFile | string;

export interface AnalyzeTextResult {
	results: AnalyzerResult[];
	analyzedSourceFiles: CompilerLocation[];
}

/** Analyze the text inputs already installed in this compiler operation. */
export function analyzeText(
	inputFiles: VirtualSourceFile[] | VirtualSourceFile,
	compiler: CompilerOperation,
	options: AnalyzerOptions = {},
): AnalyzeTextResult {
	const inputs = Array.isArray(inputFiles) ? inputFiles : [inputFiles];
	const names = inputs.flatMap((file, index) =>
		typeof file === 'string'
			? [`auto-generated-${index}.ts`]
			: file.analyze === false
				? []
				: [file.fileName],
	);
	const files = names.flatMap((name) => {
		const file = compiler.sourceFile(name);
		return file == null ? [] : [file];
	});
	return {
		results: files.map((file) => analyzeSourceFile(file, compiler, options)),
		analyzedSourceFiles: files.map((file) => compiler.location(file)),
	};
}
