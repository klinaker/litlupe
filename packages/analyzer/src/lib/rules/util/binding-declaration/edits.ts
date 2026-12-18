import type { CompilerNode } from '../../../analyze/compiler-interface.js';
import type { RuleFixActionChangeRange } from '../../../analyze/types/rule/rule-fix-action.js';
import type { Target } from './target.js';

import { makeSourceFileRange } from '../../../analyze/util/range-util.js';

export function change(
	target: Target,
	start: number,
	newText: string,
	end = start,
): RuleFixActionChangeRange {
	return {
		kind: 'changeRange',
		file: { fileName: target.file.fileName },
		range: makeSourceFileRange({ start, end }),
		newText,
	};
}

export function newline(text: string) {
	return text.includes('\r\n') ? '\r\n' : '\n';
}

export function indentAt(text: string, start: number) {
	return text.slice(text.lastIndexOf('\n', start - 1) + 1, start).match(/^[\t ]*/)?.[0] ?? '';
}

export function converter(type: string) {
	return type[0].toUpperCase() + type.slice(1);
}

export function insertMember(
	target: Target,
	lines: (indent: string) => string[],
	after?: CompilerNode,
) {
	const {
		node,
		file: { text },
		operation: op,
	} = target;
	const nl = newline(text);
	const heritage = op.nodes(node, 'heritageClauses').at(-1)!;
	const open = op.end(heritage);
	const brace = /^\s*\{/.exec(text.slice(open));
	if (!brace || text[op.end(node) - 1] !== '}') {
		return;
	}
	const start = open + brace[0].length;
	const first = op.nodes(node, 'members')[0];
	const base = indentAt(text, op.start(node));
	const sibling = after ?? first;
	const indent =
		(sibling && indentAt(text, op.start(sibling))) || base + (text.includes('\n\t') ? '\t' : '  ');
	const block = lines(indent.slice(base.length))
		.map((line) => line && indent + line)
		.join(nl);
	const end = after ? op.end(after) : start;
	const rest = text.slice(end, op.end(node));
	const trailing = /^[ \t]*(?:\/\/[^\r\n]*)?(?=\r?\n)/.exec(rest);
	if (trailing) {
		return change(target, end + trailing[0].length, `${nl}${block}`);
	}
	const spaces = /^[ \t]*/.exec(rest)![0].length;
	const next = rest[spaces] === '}' ? base : indent;
	return change(target, end, `${nl}${block}${nl}${next}`, end + spaces);
}
