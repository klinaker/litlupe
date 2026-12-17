import type { CompilerNode, LitCompilerOperation } from '../compiler-interface.js';
import type { LitLupeContext } from '../litlupe-context.js';
import type { LitCodeFixAction } from '../types/lit-code-fix-action.js';
import type { LitCodeFix } from '../types/lit-code-fix.js';
import type { RuleFixAction } from '../types/rule/rule-fix-action.js';
import type { RuleFix } from '../types/rule/rule-fix.js';

import {
	documentRangeToSFRange,
	makeSourceFileRange,
	rangeFromHtmlNodeAttr,
} from './range-util.js';

export function converRuleFixToLitCodeFix(codeFix: RuleFix, context: LitLupeContext): LitCodeFix {
	return {
		name: '',
		message: codeFix.message,
		actions: codeFix.actions.flatMap((action) =>
			ruleFixActionConverter(action, context.operation).map((edit) => ({
				...edit,
				fileName:
					action.file?.fileName ??
					(action.kind === 'changeIdentifier'
						? action.identifier.fileName
						: context.currentFileName),
			})),
		),
	};
}

function ruleFixActionConverter(
	action: RuleFixAction,
	operation: LitCompilerOperation,
): Omit<LitCodeFixAction, 'fileName'>[] {
	switch (action.kind) {
		case 'changeTagName': {
			const document = action.htmlNode.document;
			const startLocation = action.htmlNode.location.name;
			const endLocation = action.htmlNode.location.endTag;

			return [
				{
					range: documentRangeToSFRange(document, startLocation),
					newText: action.newName,
				},
				...(endLocation == null
					? []
					: [
							{
								range: documentRangeToSFRange(document, {
									start: endLocation.start + 2,
									end: endLocation.end - 1,
								}),
								newText: action.newName,
							},
						]),
			];
		}

		case 'addAttribute': {
			const htmlNode = action.htmlNode;

			return [
				{
					range: documentRangeToSFRange(htmlNode.document, {
						start: htmlNode.location.name.end,
						end: htmlNode.location.name.end,
					}),
					newText: ` ${action.name}${action.value == null ? '' : `="${action.value}"`}`,
				},
			];
		}

		case 'changeAttributeName': {
			return [
				{
					range: rangeFromHtmlNodeAttr(action.htmlAttr),
					newText: action.newName,
				},
			];
		}

		case 'changeAttributeModifier': {
			const document = action.htmlAttr.document;

			return [
				{
					// Make a range that includes the modifier.
					range: documentRangeToSFRange(document, {
						start: action.htmlAttr.location.start,
						end: action.htmlAttr.location.name.start,
					}),
					newText: action.newModifier,
				},
			];
		}

		case 'changeAssignment': {
			const assignment = action.assignment;

			if (assignment.location == null) {
				return [];
			}

			return [
				{
					range: documentRangeToSFRange(assignment.htmlAttr.document, {
						start: assignment.location.start + 2, // Offset 2 for '${'
						end: assignment.location.end - 1, // Offset 1 for '}'
					}),
					newText: action.newValue,
				},
			];
		}

		case 'import': {
			const file = operation.sourceFile(action.file.fileName)!;
			const { offset, prefix, newline } = importPosition(file, operation);
			return [
				{
					range: makeSourceFileRange({ start: offset, end: offset }),
					newText: `${prefix}import ${JSON.stringify(action.path)};${newline}`,
				},
			];
		}

		case 'changeIdentifier': {
			return [
				{
					range: makeSourceFileRange(action.identifier),
					newText: action.newText,
				},
			];
		}

		case 'changeRange': {
			return [
				{
					range: action.range,
					newText: action.newText,
				},
			];
		}

		case 'extendGlobalDeclaration': {
			if (action.file == null) {
				break;
			}

			const MEMBER_PART = `\n\t\t${action.newMembers.join('\t\t')}`;
			const DECLARATION_PART = `\n\tinterface ${action.name} {${MEMBER_PART}\n\t}`;
			const MODULE_PART = `\n\ndeclare global {${DECLARATION_PART}\n}`;

			const file = operation.sourceFile(action.file.fileName)!;
			const existingModuleDeclaration = operation
				.nodes(file, 'statements')
				.find(
					(statement) =>
						operation.is(statement, 'ModuleDeclaration') &&
						operation.value(operation.node(statement, 'name')!, 'text') === 'global',
				);

			const existingModuleBody =
				existingModuleDeclaration == null
					? undefined
					: operation.node(existingModuleDeclaration, 'body');

			// If there is no existing "global" module declaration, add an entire global module declaration
			if (existingModuleDeclaration == null) {
				return [
					{
						range: makeSourceFileRange({
							start: operation.end(file),
							end: operation.end(file),
						}),
						newText: MODULE_PART,
					},
				];
			}

			if (existingModuleBody == null || !operation.is(existingModuleBody, 'ModuleBlock')) {
				return [];
			}

			const existingDeclaration = operation
				.nodes(existingModuleBody, 'statements')
				.find(
					(statement) =>
						operation.is(statement, 'InterfaceDeclaration') &&
						operation.value(operation.node(statement, 'name')!, 'text') === action.name,
				);

			// If there is no existing declaration with "action.name", add a new declaration inside the module block
			if (existingDeclaration == null) {
				return [
					{
						range: makeSourceFileRange({
							start: operation.start(existingModuleBody) + 1,
							end: operation.start(existingModuleBody) + 1,
						}),
						newText: DECLARATION_PART,
					},
				];
			}

			// If there is an existing declaration with "action.name", add members to it
			return [
				{
					range: makeSourceFileRange({
						start: operation.end(operation.node(existingDeclaration, 'name')!) + 2,
						end: operation.end(operation.node(existingDeclaration, 'name')!) + 2,
					}),
					newText: MEMBER_PART,
				},
			];
		}
	}

	return [];
}

function importPosition(file: CompilerNode, operation: LitCompilerOperation) {
	const { text } = operation.fileInfo(file);
	const newline = text.includes('\r\n') ? '\r\n' : '\n';
	const statements = operation.nodes(file, 'statements');
	let anchor = statements.findLast((s) => operation.is(s, 'ImportDeclaration'));
	if (!anchor) {
		// A string literal is a directive only in the initial run of expression statements.
		for (const statement of statements) {
			if (
				!operation.is(statement, 'ExpressionStatement') ||
				!operation.is(operation.node(statement, 'expression')!, 'StringLiteral')
			) {
				break;
			}
			anchor = statement;
		}
	}

	if (anchor) {
		const end = operation.end(anchor);
		// Keep any trailing line comment on the statement it describes.
		const tail = /^[ \t]*(?:\/\/[^\r\n]*)?\r?\n/.exec(text.slice(end));
		return tail
			? { offset: end + tail[0].length, prefix: '', newline }
			: { offset: end, prefix: newline, newline };
	}

	// Leave leading JSDoc and @ts-ignore attached to the original statement.
	const pragma = operation
		.leadingComments(text, 0)
		.findLast(({ start, end }) =>
			/^\/\/(?:\/\s*<|\s*@ts-(?:no)?check\b)/.test(text.slice(start, end)),
		);
	const header = /^\uFEFF?(?:#![^\r\n]*\r?\n)?/.exec(text)![0];
	const offset = pragma ? text.indexOf('\n', pragma.end) + 1 : header.length;
	return { offset, prefix: '', newline };
}
