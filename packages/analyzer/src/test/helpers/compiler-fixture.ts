import type * as FileSystem from 'typescript-7.1/fs';
import type * as Sync from 'typescript-7.1/sync';
import type { API, Snapshot } from 'typescript-7.1/sync';

import { createRequire } from 'module';
import { onTestFinished } from 'vitest';

import type { LitCompiler } from '../../lib/analyze/compiler-interface.js';

import { TypeScript71Compiler } from '../../lib/analyze/typescript71-compiler.js';

const lazyRequire = createRequire(import.meta.url);

export function create71Fixture(
	text: string,
	files: readonly (readonly [string, string])[] = [],
	options: Record<string, unknown> = {},
) {
	const { API } = lazyRequire('typescript-7.1/sync') as typeof Sync;
	const { createFileSystemWithLib, createFileSystemLayer } = lazyRequire(
		'typescript-7.1/fs',
	) as typeof FileSystem;
	const api: API = new API({ collectTiming: true });
	let snapshot: Snapshot;
	try {
		snapshot = api.createSnapshot({
			openProjects: ['/tsconfig.json'],
			fileSystem: createFileSystemWithLib([
				[
					'/tsconfig.json',
					JSON.stringify({
						compilerOptions: { strict: true, noLib: true, ...options },
						files: [
							'fixture.ts',
							...files.map(([name]) => name).filter((name) => !name.endsWith('.json')),
						],
					}),
				],
				['/fixture.ts', text],
				...files,
			]),
		});
	} catch (error) {
		api.close();
		throw error;
	}
	const createCompiler = (onCapture: () => void = () => {}): LitCompiler => ({
		withOperation(callback) {
			onCapture();
			return new TypeScript71Compiler(api, () => snapshot, '/tsconfig.json').withOperation(
				callback,
			);
		},
	});
	const updateFiles = (
		updatedFiles: readonly (readonly [string, string])[],
		removedPaths: readonly string[] = [],
	) => {
		const old = snapshot;
		snapshot = old.update({
			fileSystem: createFileSystemLayer(updatedFiles, { removedPaths }),
			fileNotifications: {
				changed: updatedFiles.map(([name]) => name),
				deleted: [...removedPaths],
			},
			ensurePrograms: true,
		});
		old.dispose();
	};
	let closed = false;
	const close = () => {
		if (closed) {
			return;
		}
		closed = true;
		api.close();
	};
	onTestFinished(close);
	return {
		api,
		compiler: createCompiler(),
		createCompiler,
		get snapshot() {
			return snapshot;
		},
		update(updatedText: string) {
			updateFiles([['/fixture.ts', updatedText]]);
		},
		updateFiles,
		close,
	};
}

export const compilerFixtureText = `
interface Array<T> { length: number; [n: number]: T }
interface ReadonlyArray<T> { readonly length: number; readonly [n: number]: T }
declare const text: string;
declare const count: number;
declare const branded: string & { readonly brand: unique symbol };
declare const optional: string | undefined;
declare const nullable: string | null;
declare const nothing: unique symbol;
declare const noChange: unique symbol;
declare const withNothing: string | typeof nothing;
declare const withSymbols: string | typeof nothing | typeof noChange;
declare const choices: "a" | "b";
declare const callback: () => void;
declare const listener: { handleEvent(): void };
declare const optionalListener: { handleEvent?(): void };
declare const maybeCallback: (() => void) | undefined;
declare const badCallback: (() => void) | number;
declare const nestedListener: { handleEvent: { handleEvent(): void } };
declare const anyValue: any;
declare const unknownValue: unknown;
interface Part { marker: string }
type DirectiveFn = (part: Part) => void;
interface DirectiveResult<T> { marker: T }
declare const directive1: DirectiveFn;
declare const directive2: DirectiveResult<string>;
declare const ordinary: { value: string };
declare function generic<T extends () => void>(value: T): void;
`;
