import type { ProjectOptions } from '@litlupe/analyzer/config';
import type { InitializeParams } from 'vscode-languageserver/node';

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONFIGURATION_SECTION = 'litlupe';

export function customHtmlDataFiles({ customHtmlData }: ProjectOptions): string[] {
	const items = Array.isArray(customHtmlData) ? customHtmlData : [customHtmlData];
	return items.filter((item) => typeof item === 'string').map((file) => path.resolve(file));
}

export function resolveWorkspaceRoot(params: InitializeParams): string | undefined {
	const folder = params.workspaceFolders?.[0];
	if (folder != null) {
		const folderPath = filePathFromUri(folder.uri);
		if (folderPath != null) {
			return folderPath;
		}
	}
	if (params.rootUri != null) {
		return filePathFromUri(params.rootUri);
	}
	if (params.rootPath != null && params.rootPath.length > 0) {
		return path.resolve(params.rootPath);
	}
	return undefined;
}

export function withWorkspaceCwd(
	partial: ProjectOptions,
	workspaceRoot: string | undefined,
): ProjectOptions {
	if (typeof partial.cwd === 'string' && partial.cwd.length > 0) {
		return partial;
	}
	if (workspaceRoot == null) {
		return partial;
	}
	return { ...partial, cwd: workspaceRoot };
}

export function readPartial(value: unknown): ProjectOptions {
	const record = asRecord(value);
	if (record == null) {
		return {};
	}
	const nested = asRecord(record[CONFIGURATION_SECTION]);
	return (nested ?? record) as ProjectOptions;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (value == null || typeof value !== 'object' || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

// A compiler path and an editor URI can refer to the same file through a workspace symlink.
export function fileIdentity(fileName: string): string {
	try {
		return realpathSync.native(fileName);
	} catch {
		return path.normalize(fileName);
	}
}

export function filePathFromUri(uri: string): string | undefined {
	if (!uri.startsWith('file:')) {
		return undefined;
	}
	return fileURLToPath(uri);
}

/**
 * Nearest project config. `tsconfig.json` wins when both files sit in the same directory.
 * A closer `jsconfig.json` wins over a `tsconfig.json` further up, matching a JavaScript project root.
 */
export function findProjectConfig(fileName: string, candidates?: string[]): string | undefined {
	let dir = path.dirname(path.resolve(fileName));
	const root = path.parse(dir).root;
	while (true) {
		const tsconfig = path.join(dir, 'tsconfig.json');
		candidates?.push(tsconfig);
		if (existsSync(tsconfig)) {
			return tsconfig;
		}
		const jsconfig = path.join(dir, 'jsconfig.json');
		candidates?.push(jsconfig);
		if (existsSync(jsconfig)) {
			return jsconfig;
		}
		if (dir === root) {
			return undefined;
		}
		const parent = path.dirname(dir);
		if (parent === dir) {
			return undefined;
		}
		dir = parent;
	}
}
