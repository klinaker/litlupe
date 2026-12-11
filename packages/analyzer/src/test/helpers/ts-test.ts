import { createRequire } from 'module';
import { dirname } from 'path';
import { setTypescriptModule } from 'ts-simple-type';
import ts from 'typescript';
import { test } from 'vitest';

const nodeRequire = createRequire(import.meta.url);

setTypescriptModule(ts);

export type CompilerBackend = 'typescript6' | 'typescript71';

let activeBackend: CompilerBackend | undefined;

export function getCurrentCompilerBackend(): CompilerBackend {
	if (activeBackend != null) {
		return activeBackend;
	}
	return process.env.COMPILER_BACKEND === 'typescript71' ? 'typescript71' : 'typescript6';
}

export function getCurrentTsModule(): typeof ts {
	return ts;
}

export function getCurrentTsModuleDirectory(): string {
	return dirname(nodeRequire.resolve('typescript'));
}

type VitestFn = (title: string, fn: () => void | Promise<void>) => void;

function selectedBackends(): readonly CompilerBackend[] {
	if (process.env.COMPILER_BACKEND === 'typescript6') {
		return ['typescript6'];
	}
	if (process.env.COMPILER_BACKEND === 'typescript71') {
		return ['typescript71'];
	}
	return ['typescript6', 'typescript71'];
}

function wrapTest(testFn: VitestFn): VitestFn {
	return (title, fn) => {
		for (const backend of selectedBackends()) {
			const prefix = backend === 'typescript71' ? '[ts7.1]' : `[ts${ts.version}]`;
			testFn(`${prefix} ${title}`, async () => {
				const previousBackend = activeBackend;
				activeBackend = backend;
				setTypescriptModule(ts);
				try {
					await fn();
				} finally {
					activeBackend = previousBackend;
				}
			});
		}
	};
}

export const tsTest = Object.assign(wrapTest(test), {
	only: wrapTest(test.only),
	skip: wrapTest(test.skip),
});
