import { createRequire } from 'module';
import { dirname } from 'path';
import { setTypescriptModule } from 'ts-simple-type';
import ts from 'typescript';
import { test } from 'vitest';

const nodeRequire = createRequire(import.meta.url);

setTypescriptModule(ts);

export function getCurrentTsModule(): typeof ts {
	return ts;
}

export function getCurrentTsModuleDirectory(): string {
	return dirname(nodeRequire.resolve('typescript'));
}

type VitestFn = (title: string, fn: () => void | Promise<void>) => void;

function wrapTest(testFn: VitestFn): VitestFn {
	return (title, fn) => {
		testFn(`[ts${ts.version}] ${title}`, fn);
	};
}

export const tsTest = Object.assign(wrapTest(test), {
	only: wrapTest(test.only),
	skip: wrapTest(test.skip),
});
