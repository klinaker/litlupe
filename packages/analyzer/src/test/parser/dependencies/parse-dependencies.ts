import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative, posix } from 'path';
import { expect } from 'vitest';

import { DefaultLitLupeContext } from '../../../lib/analyze/default-litlupe-context.js';
import { parseAllIndirectImports } from '../../../lib/analyze/parse/parse-dependencies/parse-dependencies.js';
import { isFacadeModule } from '../../../lib/analyze/parse/parse-dependencies/visit-dependencies.js';
import { prepareAnalyzer } from '../../helpers/analyze.js';
import { create71Fixture } from '../../helpers/compiler-fixture.js';
import { getCurrentCompilerBackend, getCurrentTsModule, tsTest } from '../../helpers/ts-test.js';

tsTest('Correctly finds all imports in a file', () => {
	const { sourceFile, context } = prepareAnalyzer(
		[
			{ fileName: 'file1.ts', text: `` },
			{ fileName: 'file2.ts', text: `` },
			{ fileName: 'file3.ts', text: `` },
			{ fileName: 'file4.ts', text: `` },
			{
				fileName: 'file5.ts',
				text: `
				import "./file1";
				import * as f2 from "./file2";
				import { } from "./file3";

				(async () => {
					await import("./file4");
				})();
		`,
				entry: true,
			},
		],
		{},
		{ moduleResolution: getCurrentTsModule().ModuleResolutionKind.Bundler },
	);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file1.ts', 'file2.ts', 'file3.ts', 'file4.ts', 'file5.ts']);
});

tsTest(
	'Correctly follows all project-internal imports with (default) maxInternalDepth=Infinity',
	() => {
		const { sourceFile, context } = prepareAnalyzer([
			{ fileName: 'file1.ts', text: ` ` },
			{ fileName: 'file2.ts', text: `import * from "./file1"` },
			{ fileName: 'file3.ts', text: `import * from "./file2"` },
			{ fileName: 'file4.ts', text: `import * from "./file3"` },
			{ fileName: 'file5.ts', text: `import * from "./file4"`, entry: true },
		]);

		const dependencies = context.withOperation(sourceFile.fileName, () =>
			parseAllIndirectImports(sourceFile.fileName, context),
		);

		const sortedFileNames = Array.from(dependencies)
			.map((file) => posix.relative('/', posix.resolve('/', file)))
			.sort();

		expect(sortedFileNames).toEqual(['file1.ts', 'file2.ts', 'file3.ts', 'file4.ts', 'file5.ts']);
	},
);

tsTest('Correctly follows project-internal imports with maxInternalDepth=1', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `export class MyClass { }` },
		{ fileName: 'file2.ts', text: `import * from "./file1";export class MyClass { }` },
		{ fileName: 'file3.ts', text: `import * from "./file2";export class MyClass { }`, entry: true },
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 1 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file2.ts', 'file3.ts']);
});

tsTest('Correctly follows project-internal imports with maxInternalDepth=5', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `export class MyClass { }` },
		{ fileName: 'file2.ts', text: `import * from "./file1";export class MyClass { }` },
		{ fileName: 'file3.ts', text: `import * from "./file2";export class MyClass { }` },
		{ fileName: 'file4.ts', text: `import * from "./file3";export class MyClass { }` },
		{ fileName: 'file5.ts', text: `import * from "./file4";export class MyClass { }` },
		{ fileName: 'file6.ts', text: `import * from "./file5";export class MyClass { }` },
		{ fileName: 'file7.ts', text: `import * from "./file6";export class MyClass { }`, entry: true },
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 5 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual([
		'file2.ts',
		'file3.ts',
		'file4.ts',
		'file5.ts',
		'file6.ts',
		'file7.ts',
	]);
});

tsTest('Correctly follows project-external imports with maxExternalDepth=1', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
		{ fileName: 'node_modules/file2.ts', text: `import * from "./file1";export class MyClass { }` },
		{
			fileName: 'node_modules/file3.ts',
			text: `import * from "./file2";export class MyClass { }`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxExternalDepth: 1 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['node_modules/file2.ts', 'node_modules/file3.ts']);
});

tsTest('Correctly follows project-external imports with maxExternalDepth=5', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
		{ fileName: 'node_modules/file2.ts', text: `import * from "./file1";export class MyClass { }` },
		{ fileName: 'node_modules/file3.ts', text: `import * from "./file2";export class MyClass { }` },
		{ fileName: 'node_modules/file4.ts', text: `import * from "./file3";export class MyClass { }` },
		{ fileName: 'node_modules/file5.ts', text: `import * from "./file4";export class MyClass { }` },
		{ fileName: 'node_modules/file6.ts', text: `import * from "./file5";export class MyClass { }` },
		{
			fileName: 'node_modules/file7.ts',
			text: `import * from "./file6";export class MyClass { }`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxExternalDepth: 5 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual([
		'node_modules/file2.ts',
		'node_modules/file3.ts',
		'node_modules/file4.ts',
		'node_modules/file5.ts',
		'node_modules/file6.ts',
		'node_modules/file7.ts',
	]);
});

tsTest(
	'Correctly resets depth when going from internal to external module with maxInternalDepth=1',
	() => {
		const { sourceFile, context } = prepareAnalyzer([
			{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
			{
				fileName: 'node_modules/file2.ts',
				text: `import * from "./file1";export class MyClass { }`,
			},
			{
				fileName: 'file3.ts',
				text: `import * from "./node_modules/file2";export class MyClass { }`,
				entry: true,
			},
		]);

		const dependencies = context.withOperation(sourceFile.fileName, () =>
			parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 1 }),
		);

		const sortedFileNames = Array.from(dependencies)
			.map((file) => posix.relative('/', posix.resolve('/', file)))
			.sort();
		expect(sortedFileNames).toEqual(['file3.ts', 'node_modules/file2.ts']);
	},
);

tsTest(
	'Correctly resets depth when going from internal to external module with maxInternalDepth=2',
	() => {
		const { sourceFile, context } = prepareAnalyzer([
			{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
			{
				fileName: 'node_modules/file2.ts',
				text: `import * from "./file1";export class MyClass { }`,
			},
			{
				fileName: 'file3.ts',
				text: `import * from "./node_modules/file2";export class MyClass { }`,
			},
			{
				fileName: 'file4.ts',
				text: `import * from "./file3";export class MyClass { }`,
				entry: true,
			},
		]);

		const dependencies = context.withOperation(sourceFile.fileName, () =>
			parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 2 }),
		);

		const sortedFileNames = Array.from(dependencies)
			.map((file) => posix.relative('/', posix.resolve('/', file)))
			.sort();

		expect(sortedFileNames).toEqual(['file3.ts', 'file4.ts', 'node_modules/file2.ts']);
	},
);

tsTest(
	'Correctly resets depth when going from internal to external module when first external module is a facade module',
	() => {
		const { sourceFile, context } = prepareAnalyzer([
			{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
			{
				fileName: 'node_modules/file2.ts',
				text: `import * from "./file1";export class MyClass { }`,
			},
			{ fileName: 'node_modules/file3.ts', text: `import * from "./file2"` },
			{
				fileName: 'file4.ts',
				text: `import * from "./node_modules/file3";export class MyClass { }`,
				entry: true,
			},
		]);

		const dependencies = context.withOperation(sourceFile.fileName, () =>
			parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 1 }),
		);

		const sortedFileNames = Array.from(dependencies)
			.map((file) => posix.relative('/', posix.resolve('/', file)))
			.sort();

		expect(sortedFileNames).toEqual(['file4.ts', 'node_modules/file2.ts', 'node_modules/file3.ts']);
	},
);

tsTest(
	'Correctly follows modules when going from internal to external module when second external module is a facade module',
	() => {
		const { sourceFile, context } = prepareAnalyzer([
			{ fileName: 'node_modules/file1.ts', text: `export class MyClass { }` },
			{
				fileName: 'node_modules/file2.ts',
				text: `import * from "./file1";export class MyClass { }`,
			},
			{ fileName: 'node_modules/file3.ts', text: `import * from "./file2"` },
			{
				fileName: 'node_modules/file4.ts',
				text: `import * from "./file3";export class MyClass { }`,
			},
			{
				fileName: 'file5.ts',
				text: `import * from "./node_modules/file4";export class MyClass { }`,
				entry: true,
			},
		]);

		const dependencies = context.withOperation(sourceFile.fileName, () =>
			parseAllIndirectImports(sourceFile.fileName, context, {
				maxInternalDepth: 1,
				maxExternalDepth: 2,
			}),
		);

		const sortedFileNames = Array.from(dependencies)
			.map((file) => posix.relative('/', posix.resolve('/', file)))
			.sort();

		expect(sortedFileNames).toEqual([
			'file5.ts',
			'node_modules/file2.ts',
			'node_modules/file3.ts',
			'node_modules/file4.ts',
		]);
	},
);

tsTest('Correctly handles recursive imports', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `import * from "./file3"` },
		{ fileName: 'file2.ts', text: `import * from "./file1"` },
		{ fileName: 'file3.ts', text: `import * from "./file2"`, entry: true },
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file1.ts', 'file2.ts', 'file3.ts']);
});

tsTest('Correctly follows both exports and imports', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `` },
		{ fileName: 'file2.ts', text: `export * from "./file1"` },
		{ fileName: 'file3.ts', text: `import * from "./file2"`, entry: true },
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file1.ts', 'file2.ts', 'file3.ts']);
});

tsTest('Correctly identifies facade modules', () => {
	const { context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `export class MyClass { }` },
		{ fileName: 'file2.ts', text: `export * from "./file1";` },
		{ fileName: 'file3.ts', text: `import * from "./file1";` },
		{ fileName: 'file4.ts', text: `import * from "./file1"; export * from "./file2";` },
		{ fileName: 'file5.ts', text: `import * from "./file2"; export class MyClass { }"` },
	]);

	expect(
		context.withOperation('file1.ts', () =>
			isFacadeModule(context.operation.sourceFile('file1.ts')!, context.operation),
		),
	).toBe(false);
	expect(
		context.withOperation('file2.ts', () =>
			isFacadeModule(context.operation.sourceFile('file2.ts')!, context.operation),
		),
	).toBe(true);
	expect(
		context.withOperation('file3.ts', () =>
			isFacadeModule(context.operation.sourceFile('file3.ts')!, context.operation),
		),
	).toBe(true);
	expect(
		context.withOperation('file4.ts', () =>
			isFacadeModule(context.operation.sourceFile('file4.ts')!, context.operation),
		),
	).toBe(true);
	expect(
		context.withOperation('file5.ts', () =>
			isFacadeModule(context.operation.sourceFile('file5.ts')!, context.operation),
		),
	).toBe(false);
});

tsTest('Correctly follows facade modules one level', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `export class MyClass { }` },
		{ fileName: 'file2.ts', text: `import * from "./file1"; export class MyClass { }` },
		{ fileName: 'file3.ts', text: `import * from "./file2";` },
		{
			fileName: 'file4.ts',
			text: `import * from "./file3"; export class MyClass { }"`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 1 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file2.ts', 'file3.ts', 'file4.ts']);
});

tsTest('Correctly follows facade modules multiple levels', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file0.ts', text: `export class MyClass { }` },
		{ fileName: 'file1.ts', text: `export * from "./file0"; export class MyClass { }` },
		{ fileName: 'file2.ts', text: `export * from "./file1";` },
		{ fileName: 'file3.ts', text: `import * from "./file2";` },
		{
			fileName: 'file4.ts',
			text: `import * from "./file3"; export class MyClass { }"`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context, { maxInternalDepth: 1 }),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file1.ts', 'file2.ts', 'file3.ts', 'file4.ts']);
});

tsTest('Ignores type-only imports in a file', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `` },
		{
			fileName: 'file2.ts',
			text: `
				import type { MyElement } from "./file1";
			`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file2.ts']);
});

tsTest('Ignores imports with type-only bindings in a file', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `` },
		{
			fileName: 'file2.ts',
			text: `
				import { type MyElement } from "./file1";
			`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file2.ts']);
});

tsTest('Ignores type-only exports in a file', () => {
	const { sourceFile, context } = prepareAnalyzer([
		{ fileName: 'file1.ts', text: `` },
		{
			fileName: 'file2.ts',
			text: `
				export type { MyElement } from "./file1";
			`,
			entry: true,
		},
	]);

	const dependencies = context.withOperation(sourceFile.fileName, () =>
		parseAllIndirectImports(sourceFile.fileName, context),
	);

	const sortedFileNames = Array.from(dependencies)
		.map((file) => posix.relative('/', posix.resolve('/', file)))
		.sort();

	expect(sortedFileNames).toEqual(['file2.ts']);
});

for (const cached of [true, false]) {
	tsTest(
		`Resolves conditional imports, exports and dynamic imports ${cached ? 'with' : 'without'} the program cache`,
		() => {
			const ts = getCurrentTsModule();
			const directory = realpathSync(mkdtempSync(join(tmpdir(), 'lit-module-resolution-')));
			try {
				const packageDir = join(directory, 'node_modules', 'conditional');
				mkdirSync(packageDir, { recursive: true });
				writeFileSync(
					join(packageDir, 'package.json'),
					JSON.stringify({
						exports: { import: './import.d.mts', require: './require.d.cts' },
					}),
				);
				writeFileSync(join(packageDir, 'import.d.mts'), 'export const value: string;');
				writeFileSync(join(packageDir, 'require.d.cts'), 'export const value: number;');
				const entry = join(directory, 'entry.cts');
				writeFileSync(
					entry,
					`
				import { value } from "conditional";
				export { value as reexport } from "conditional";
				void import("conditional");
				void import("unresolved");
			`,
				);
				const options = {
					module: ts.ModuleKind.NodeNext,
					moduleResolution: ts.ModuleResolutionKind.NodeNext,
				};
				const program = ts.createProgram([entry], options, ts.createCompilerHost(options, true));
				const fixture71 =
					getCurrentCompilerBackend() === 'typescript71'
						? create71Fixture(
								'',
								[
									[entry, program.getSourceFile(entry)!.text],
									[
										join(packageDir, 'package.json'),
										JSON.stringify({
											exports: { import: './import.d.mts', require: './require.d.cts' },
										}),
									],
									[join(packageDir, 'import.d.mts'), 'export const value: string;'],
									[join(packageDir, 'require.d.cts'), 'export const value: number;'],
								],
								{ module: 'nodenext', moduleResolution: 'nodenext' },
							)
						: undefined;
				const context = new DefaultLitLupeContext({
					ts,
					compiler: fixture71?.compiler,
					getProgram: () =>
						cached ? program : { ...program, getModuleResolutionCache: () => undefined },
				});
				const dependencies = context.withOperation(entry, () =>
					parseAllIndirectImports(entry, context),
				);
				expect(Array.from(dependencies, (file) => relative(directory, file)).sort()).toEqual([
					'entry.cts',
					'node_modules/conditional/import.d.mts',
					'node_modules/conditional/require.d.cts',
				]);
			} finally {
				rmSync(directory, { recursive: true, force: true });
			}
		},
	);
}
