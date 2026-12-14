import type {
	CompilerFileInfo,
	CompilerType,
	LitCompilerOperation,
} from '../../../analyze/compiler-interface.js';
import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { HtmlDocument } from '../../../analyze/parse/document/text-document/html-document/html-document.js';
import {
	HtmlNodeAttrAssignmentKind as Assignment,
	type IHtmlNodeAttrAssignmentExpression,
} from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import { rangeFromHtmlNode, rangeFromHtmlNodeAttr } from '../../../analyze/util/range-util.js';
import { getDirective } from '../directive/get-directive.js';
import { inferTypeFromAssignment } from '../type/infer-type-from-assignment.js';

type Primitive = 'string' | 'boolean' | 'number';

export interface Binding {
	name: string;
	member: string;
	property: boolean;
	type: Primitive;
}

export function projectSource(file: CompilerFileInfo): boolean {
	return (
		!file.isDefaultLibrary &&
		!file.isExternalLibrary &&
		!file.isDeclarationFile &&
		!/(^|[\\/])node_modules[\\/]/.test(file.fileName)
	);
}

function primitive(type: CompilerType, op: LitCompilerOperation): Primitive | undefined {
	const info = op.typeInfo(type);
	if (info.kind === 'union') {
		const kinds = new Set(op.constituents(type).map((part) => primitive(part, op)));
		return kinds.size === 1 ? kinds.values().next().value : undefined;
	}
	const kind = info.kind === 'literal' ? typeof info.literal : info.kind;
	return kind === 'string' || kind === 'boolean' || kind === 'number' ? kind : undefined;
}

function infer(attr: HtmlNodeAttr, context: RuleModuleContext): Primitive | undefined {
	const { assignment, modifier } = attr;
	// parse5 also recovers malformed values (e.g. attr==value) as static strings.
	const raw = attr.document.virtualDocument.text.slice(attr.location.name.end, attr.location.end);
	if (!/^\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)$/.test(raw)) {
		return;
	}
	if (!assignment) {
		return;
	}
	if (assignment.kind === Assignment.STRING) {
		return modifier == null ? 'string' : undefined;
	}
	if (assignment.kind !== Assignment.EXPRESSION) {
		return;
	}
	const type = expressionType(assignment, context);
	if (modifier === '?') {
		return type === 'boolean' ? type : undefined;
	}
	return modifier == null && type ? 'string' : type;
}

function expressionType(assignment: IHtmlNodeAttrAssignmentExpression, context: RuleModuleContext) {
	const op = context.operation;
	const { expression } = assignment;
	if (
		expression.start === expression.end ||
		!op.nodeAt(expression) ||
		getDirective(assignment, context)
	) {
		return;
	}
	return primitive(inferTypeFromAssignment(assignment, op), op);
}

function memberName(attr: HtmlNodeAttr, text: string) {
	const { start, end } = rangeFromHtmlNodeAttr(attr);
	const name = text.slice(start, end);
	// The HTML parser folds case even on JavaScript property bindings.
	const property = attr.modifier === '.';
	const valid = property ? /^[a-zA-Z$][\w$]*$/ : /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*$/;
	if (!valid.test(name) || name.toLowerCase() !== attr.name) {
		return;
	}
	const member = name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
	if (['constructor', 'prototype', '__proto__'].includes(member)) {
		return;
	}
	return { name, member, property };
}

export function bindingAt(attr: HtmlNodeAttr, context: RuleModuleContext): Binding | undefined {
	const { start, end } = rangeFromHtmlNode(attr.htmlNode);
	const tagName = attr.htmlNode.tagName;
	if (!tagName.includes('-') || context.file.text.slice(start, end).toLowerCase() !== tagName) {
		return;
	}
	const names = memberName(attr, context.file.text);
	const type = infer(attr, context);
	if (names && type) {
		return { ...names, type };
	}
	return;
}

function conflicts(other: HtmlNodeAttr, binding: Binding, context: RuleModuleContext): boolean {
	if (other.modifier === '@') {
		return false;
	}
	const candidate = memberName(other, context.file.text);
	if (candidate?.member.toLowerCase() !== binding.member.toLowerCase()) {
		return false;
	}
	return (
		candidate.name !== binding.name ||
		candidate.property !== binding.property ||
		infer(other, context) !== binding.type
	);
}

function* uses(tag: string, context: RuleModuleContext) {
	const { operation, documentStore, config } = context;
	const files =
		operation.sourceFileNames?.() ??
		operation.sourceFiles().map((source) => operation.fileInfo(source).fileName);
	for (const fileName of files) {
		if (/(?:\.d\.[cm]?ts$|[\\/]node_modules[\\/])/.test(fileName)) {
			continue;
		}
		const source = operation.sourceFile(fileName);
		if (!source) {
			continue;
		}
		const file = operation.fileInfo(source);
		if (!projectSource(file) || !file.text.toLowerCase().includes('<' + tag)) {
			continue;
		}
		for (const document of documentStore.getDocumentsInFile(fileName, config, operation)) {
			if (document instanceof HtmlDocument) {
				yield { file, document };
			}
		}
	}
}

export function conflictingUse(tag: string, binding: Binding, context: RuleModuleContext): boolean {
	for (const { file, document } of uses(tag, context)) {
		const local = { ...context, file };
		for (const node of document.nodes()) {
			if (
				node.tagName === tag &&
				node.attributes.some((other) => conflicts(other, binding, local))
			) {
				return true;
			}
		}
	}
	return false;
}
