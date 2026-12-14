import type { CompilerLocation } from '../../../compiler-interface.js';
import type { LitLupeContext } from '../../../litlupe-context.js';
import type { LitRenameLocation } from '../../../types/lit-rename-location.js';

import { HtmlDocument } from '../../../parse/document/text-document/html-document/html-document.js';
import { documentRangeToSFRange, makeSourceFileRange } from '../../../util/range-util.js';

export function renameLocationsForTagName(
	tagName: string,
	context: LitLupeContext,
	newName?: string,
): LitRenameLocation[] {
	const locations: LitRenameLocation[] = [];
	const operation = context.operation;
	const tagNameNodes: CompilerLocation[] = [];

	const projectFiles = new Set<string>();
	let libraryDefinition = false;
	let localRegistration = false;
	for (const sourceFile of operation.sourceFiles()) {
		const file = operation.fileInfo(sourceFile);
		const definitions = context.definitionStore.getDefinitionsInFile(file);
		const library =
			file.isDefaultLibrary ||
			file.isExternalLibrary ||
			/(?:^|\/)node_modules\//.test(file.fileName);
		for (const definition of definitions) {
			// The single-name index can lose a surviving registration when another file changes.
			if (definition.tagName === newName) {
				return [];
			}
			if (definition.tagName !== tagName) {
				continue;
			}
			const registers = definition.hasRegistration && !file.isDeclarationFile;
			if (library) {
				if (registers) {
					return [];
				}
				libraryDefinition = true;
			} else {
				if (registers) {
					localRegistration = true;
				}
				tagNameNodes.push(...definition.tagNameNodes);
			}
		}
		if (library) {
			continue;
		}
		const { fileName } = file;
		projectFiles.add(fileName);
		for (const document of context.documentStore.getDocumentsInFile(
			fileName,
			context.config,
			operation,
		)) {
			if (!(document instanceof HtmlDocument)) {
				continue;
			}
			for (const node of document.nodes()) {
				if (node.tagName !== tagName) {
					continue;
				}
				locations.push({ fileName, range: documentRangeToSFRange(document, node.location.name) });
				if (node.location.endTag != null) {
					const start = node.location.endTag.start + 2;
					locations.push({
						fileName,
						range: documentRangeToSFRange(document, { start, end: start + tagName.length }),
					});
				}
			}
		}
	}
	// A local type-map augmentation alone cannot claim a library's tag.
	if (libraryDefinition && !localRegistration) {
		return [];
	}

	// Discovery records the resolved literal itself, including decorator arguments
	// and HTMLElementTagNameMap keys. Several registrations can share a constant.
	const seen = new Set<string>();
	for (const location of tagNameNodes) {
		// A local registration may resolve to an imported constant. Never rename only its uses.
		if (!projectFiles.has(location.fileName)) {
			return [];
		}
		const node = operation.nodeAt(location);
		if (node == null) {
			return [];
		}
		let start: number;
		let end: number;
		if (operation.is(node, 'StringLiteralLike')) {
			if (operation.value(node, 'text') !== tagName) {
				return [];
			}
			start = operation.start(node) + 1;
			end = operation.end(node) - 1;
		} else if (operation.is(node, 'JSDocTag')) {
			const match = /^@\S+\s+(\S+)/.exec(operation.text(node));
			if (match?.[1] !== tagName) {
				return [];
			}
			end = operation.start(node) + match[0].length;
			start = end - tagName.length;
		} else {
			return [];
		}
		const key = `${location.fileName}:${start}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		locations.push({
			fileName: location.fileName,
			range: makeSourceFileRange({ start, end }),
		});
	}

	return locations;
}
