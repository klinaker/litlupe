import { join } from 'path';
import { expect, onTestFinished } from 'vitest';

import type { ComponentHeritageClause } from '../../../analyze/types/component-declaration.js';

import { analyzeHTMLElement } from '../../../analyze/analyze-html-element.js';
import { TypeScript6CompilerOperation } from '../../../analyze/typescript6-compiler.js';
import { resolveLocation } from '../../../analyze/util/compiler-util.js';
import { getCurrentTsModule, getCurrentTsModuleDirectory, tsTest } from '../../helpers/ts-test.js';
import { getComponentProp } from '../../helpers/util.js';

tsTest('analyzeHTMLElement returns correct result', () => {
	const tsModule = getCurrentTsModule();
	const program = tsModule.createProgram([join(getCurrentTsModuleDirectory(), 'lib.dom.d.ts')], {});
	const operation = new TypeScript6CompilerOperation(tsModule, program);
	onTestFinished(() => operation.close());
	const result = analyzeHTMLElement(operation);

	expect(result).toBeTruthy();

	const ext = getAllInheritedNames(result!.heritageClauses, operation);

	// Test that the node extends some of the interfaces
	expect(ext.has('GlobalEventHandlers')).toBeTruthy();
	expect(ext.has('EventTarget')).toBeTruthy();
	expect(ext.has('Node')).toBeTruthy();
	expect(ext.has('ElementContentEditable')).toBeTruthy();

	// From ElementContentEditable interface
	expect(getComponentProp(result!.members, 'contentEditable')).toBeTruthy();
	// From Node interface
	expect(getComponentProp(result!.members, 'baseURI')).toBeTruthy();
	// From EventTarget interface
	expect(result!.methods.find((m) => m.name === 'addEventListener')).toBeTruthy();
});

function getAllInheritedNames(
	heritageClauses: ComponentHeritageClause[],
	operation: TypeScript6CompilerOperation,
	names: Set<string> = new Set(),
) {
	for (const heritageClause of heritageClauses) {
		names.add(operation.text(resolveLocation(heritageClause.identifier, operation)!));
		if (heritageClause.declaration != null) {
			getAllInheritedNames(heritageClause.declaration.heritageClauses, operation, names);
		}
	}

	return names;
}
