import { join } from 'path';
import { expect, onTestFinished } from 'vitest';

import { analyzeSourceFile } from '../../../analyze/analyze-source-file.js';
import { TypeScript6CompilerOperation } from '../../../analyze/typescript6-compiler.js';
import { getCurrentTsModule, getCurrentTsModuleDirectory, tsTest } from '../../helpers/ts-test.js';

tsTest('analyzeSourceFile on lib.dom.ts returns correct result', () => {
	const tsModule = getCurrentTsModule();
	const program = tsModule.createProgram([join(getCurrentTsModuleDirectory(), 'lib.dom.d.ts')], {});

	const endsWithLibDom = 'lib.dom.d.ts';

	const domLibSourceFile = program
		.getSourceFiles()
		.find((sf) => sf.fileName.endsWith(endsWithLibDom));
	if (domLibSourceFile == null) {
		throw new Error(
			`Couldn't find '${endsWithLibDom}'. Have you included the 'dom' lib in your tsconfig?`,
		);
	}

	const operation = new TypeScript6CompilerOperation(tsModule, program);
	onTestFinished(() => operation.close());
	const result = analyzeSourceFile(operation.importNode(domLibSourceFile), operation, {
		config: {
			features: ['event', 'member', 'slot', 'csspart', 'cssproperty'],
			analyzeGlobalFeatures: false, // Don't analyze global features in lib.dom.d.ts
			analyzeDefaultLib: true,
			analyzeDependencies: true,
			analyzeAllDeclarations: false,
			excludedDeclarationNames: ['HTMLElement'],
		},
	});

	expect(result).toBeTruthy();

	const scriptDefinition = result.componentDefinitions?.find((d) => d.tagName === 'script');
	expect(scriptDefinition).toBeTruthy();

	const srcProperty = scriptDefinition!.declaration?.members.find(
		(m) => m.kind === 'property' && m.propName === 'src',
	);

	expect(srcProperty).toBeTruthy();
	expect(
		srcProperty!.visibility === undefined || srcProperty!.visibility === 'public',
		`srcProperty!.visibility is "${srcProperty!.visibility}"`,
	).toBe(true);
});
