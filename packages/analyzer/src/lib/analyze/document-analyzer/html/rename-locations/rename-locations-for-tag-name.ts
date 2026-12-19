import type {
	CompilerFileInfo,
	CompilerLocation,
	CompilerNode,
	LitCompilerOperation,
} from '../../../compiler-interface.js';
import type { LitLupeContext } from '../../../litlupe-context.js';
import type { HtmlNode } from '../../../types/html-node/html-node-types.js';
import type { LitRenameLocation } from '../../../types/lit-rename-location.js';
import type { SourceFileRange } from '../../../types/range.js';

import { HtmlDocument } from '../../../parse/document/text-document/html-document/html-document.js';
import { documentRangeToSFRange, makeSourceFileRange } from '../../../util/range-util.js';

export function literalTagNameRanges(node: HtmlNode, source: string): SourceFileRange[] {
	const { name, endTag } = node.location;
	const ranges = [documentRangeToSFRange(node.document, name)];
	if (endTag != null) {
		const start = endTag.start + 2;
		ranges.push(
			documentRangeToSFRange(node.document, { start, end: start + (name.end - name.start) }),
		);
	}
	// A virtual substitution can match a real tag name. Check both spellings independently
	// against the compiler snapshot, where each interpolation still contains its ${...}.
	return ranges.filter(({ start, end }) => source.slice(start, end).toLowerCase() === node.tagName);
}

export function registrationTagNameRange(
	operation: LitCompilerOperation,
	node: CompilerNode,
	tagName: string,
): SourceFileRange | undefined {
	if (operation.is(node, 'StringLiteralLike')) {
		// Parser recovery preserves the decoded value even when the closing quote is missing.
		const raw = operation.text(node);
		if (raw.length < 2 || raw.at(-1) !== raw[0] || operation.value(node, 'text') !== tagName) {
			return undefined;
		}
		return makeSourceFileRange({ start: operation.start(node) + 1, end: operation.end(node) - 1 });
	}
	if (operation.is(node, 'JSDocTag')) {
		const match = /^@\S+\s+(\S+)/.exec(operation.text(node));
		if (match?.[1] === tagName) {
			const end = operation.start(node) + match[0].length;
			return makeSourceFileRange({ start: end - tagName.length, end });
		}
	}
	return undefined;
}

function inProject(file: CompilerFileInfo): boolean {
	return (
		!file.isDefaultLibrary &&
		!file.isExternalLibrary &&
		!/(?:^|\/)node_modules\//.test(file.fileName)
	);
}

export function renameLocationsForTagName(
	tagName: string,
	context: LitLupeContext,
	newName?: string,
): LitRenameLocation[] {
	const locations: LitRenameLocation[] = [];
	const operation = context.operation;
	const tagNameNodes: CompilerLocation[] = [];

	if (newName != null && context.definitionStore.getDefinitionsForTagName(newName).length) {
		return [];
	}
	let libraryDefinition = false;
	let localRegistration = false;
	for (const definition of context.definitionStore.getDefinitionsForTagName(tagName)) {
		const source = operation.sourceFile(definition.sourceFile.fileName);
		if (!source) {
			return [];
		}
		const file = operation.fileInfo(source);
		const registers = definition.hasRegistration && !file.isDeclarationFile;
		if (!inProject(file)) {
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
	// A local type-map augmentation alone cannot claim a library's tag.
	if (libraryDefinition && !localRegistration) {
		return [];
	}
	const projectFiles = new Set<string>();
	for (const source of operation.sourceFiles()) {
		const file = operation.fileInfo(source);
		if (!inProject(file)) {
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
				for (const range of literalTagNameRanges(node, file.text)) {
					locations.push({ fileName, range });
				}
			}
		}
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
		const range = node && registrationTagNameRange(operation, node, tagName);
		if (range == null) {
			return [];
		}
		const key = `${location.fileName}:${range.start}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		locations.push({ fileName: location.fileName, range });
	}

	return locations;
}
