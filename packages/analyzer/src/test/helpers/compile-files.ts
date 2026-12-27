import type { CompilerHost, CompilerOptions, Program, SourceFile } from 'typescript';

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { ModuleKind, ScriptTarget } from 'typescript';

import { getCurrentTsModule, getCurrentTsModuleDirectory } from './ts-test.js';

export interface ITestFile {
	fileName?: string;
	text: string;
	entry?: boolean;
}

export type TestFile = ITestFile | string;

/** Default library ASTs shared by every test in a worker, as TypeScript's DocumentRegistry does. */
const libraryFiles = new Map<string, SourceFile>();

export function normalizeTestFiles(inputFiles: TestFile[] | TestFile = []): {
	files: Array<ITestFile & { fileName: string }>;
	entryFile: ITestFile & { fileName: string };
} {
	const files = (Array.isArray(inputFiles) ? inputFiles : [inputFiles]).map((file) =>
		typeof file === 'string'
			? {
					text: file,
					fileName: `auto-generated-${Math.floor(Math.random() * 100000)}.ts`,
					entry: true,
				}
			: {
					...file,
					fileName: file.fileName || `auto-generated-${Math.floor(Math.random() * 100000)}.ts`,
				},
	);
	const entryFile = files.find((file) => file.entry === true) ?? files[0];
	return { files, entryFile };
}

/**
 * Compiles 'virtual' files with TypeScript
 */
export function compileFiles(
	inputFiles: TestFile[] | TestFile = [],
	options: CompilerOptions = {},
): { program: Program; sourceFile: SourceFile } {
	const ts = getCurrentTsModule();
	const { files, entryFile } = normalizeTestFiles(inputFiles);

	const readFile = (fileName: string): string | undefined => {
		const matchedFile = files.find((currentFile) => currentFile.fileName === fileName);
		if (matchedFile != null) {
			return matchedFile.text;
		}

		const resolved = fileName.includes('/')
			? fileName
			: join(getCurrentTsModuleDirectory(), fileName);
		return existsSync(resolved) ? readFileSync(resolved, 'utf8') : undefined;
	};
	const fileExists = (fileName: string): boolean => {
		return files.some((currentFile) => currentFile.fileName === fileName);
	};

	const compilerOptions: CompilerOptions = {
		module: ModuleKind.ESNext,
		target: ScriptTarget.ESNext,
		allowJs: true,
		sourceMap: false,
		strict: true, // if strict = false, "undefined" and "null" will be removed from union types.
		// Load the DOM via the `lib` option instead of adding lib.dom.d.ts as a
		// root name: on TypeScript < 6 the root-name approach makes the checker
		// resolve generic member types such as `items: T[]` to the empty object
		// type, which breaks generic component inference in the tests.
		lib: ['lib.dom.d.ts', 'lib.esnext.d.ts'],
		...options,
	};

	const compilerHost: CompilerHost = {
		writeFile: () => {},
		readFile,
		fileExists,
		getSourceFile(fileName, languageVersion): SourceFile | undefined {
			const isLibrary =
				/^lib\.[\w.]+\.d\.ts$/.test(fileName) && !files.some((file) => file.fileName === fileName);
			const key = `${JSON.stringify(languageVersion)} ${fileName}`;
			const cached = isLibrary ? libraryFiles.get(key) : undefined;
			if (cached != null) {
				return cached;
			}

			const sourceText = this.readFile(fileName);
			if (sourceText == null) {
				return undefined;
			}

			const sourceFile = ts.createSourceFile(fileName, sourceText, languageVersion, true);
			if (isLibrary) {
				libraryFiles.set(key, sourceFile);
			}
			return sourceFile;
		},

		getCurrentDirectory() {
			return './';
		},

		getDirectories(directoryName: string) {
			return ts.sys.getDirectories(directoryName);
		},

		getDefaultLibFileName(options: CompilerOptions): string {
			return ts.getDefaultLibFileName(options);
		},

		getCanonicalFileName(fileName: string): string {
			return this.useCaseSensitiveFileNames() ? fileName : fileName.toLowerCase();
		},

		getNewLine(): string {
			return ts.sys.newLine;
		},

		useCaseSensitiveFileNames() {
			return ts.sys.useCaseSensitiveFileNames;
		},
	};

	const program = ts.createProgram({
		rootNames: files.map((file) => file.fileName),
		options: compilerOptions,
		host: compilerHost,
	});

	// We need to overwrite this so the traversal of external modules can be tested.
	program.isSourceFileFromExternalLibrary = (sourceFile: SourceFile): boolean => {
		const filename = sourceFile.fileName;
		return filename.includes('node_modules');
	};

	const entrySourceFile = program.getSourceFile(entryFile.fileName) ?? program.getSourceFiles()[0];

	return {
		program,
		sourceFile: entrySourceFile,
	};
}
