import type { CompilerNode } from '../../../analyze/compiler-interface.js';
import type { RuleFix } from '../../../analyze/types/rule/rule-fix.js';
import type { Binding } from './binding.js';
import type { Target } from './target.js';

import { propertyDecorator } from './decorators.js';
import { change, converter, indentAt, newline } from './edits.js';

function options(binding: Binding, quote: string) {
	if (binding.property) {
		return 'attribute: false';
	}
	const mapping =
		binding.name === binding.member ? '' : `, attribute: ${quote}${binding.name}${quote}`;
	return `type: ${converter(binding.type)}${mapping}`;
}

function field(binding: Binding, standard: boolean) {
	const { member, type } = binding;
	const prefix = standard ? 'accessor ' : '';
	if (!binding.property && type === 'boolean') {
		return `${prefix}${member} = false;`;
	}
	return standard ? `accessor ${member}: ${type} | undefined;` : `${member}?: ${type};`;
}

function insertMember(target: Target, after: CompilerNode | undefined, lines: string[]) {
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
	const block = indent + lines.join(nl + indent);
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

function standardDecorators(target: Target, binding: Binding) {
	const { operation: op, file, node } = target;
	const settings = op.decoratorSettings?.();
	if (!settings || !/\.[cm]?tsx?$/.test(file.fileName)) {
		return;
	}
	const standard = !settings.experimentalDecorators;
	if (!standard && settings.useDefineForClassFields) {
		return;
	}
	if (!binding.property && op.resolveName?.(converter(binding.type), node)) {
		return;
	}
	return standard;
}

export function reactiveProperty(target: Target, binding: Binding): RuleFix | undefined {
	const standard = standardDecorators(target, binding);
	if (standard == null) {
		return;
	}
	const decorator = propertyDecorator(target, standard);
	if (!decorator) {
		return;
	}
	const member = insertMember(target, decorator.after, [
		`@${decorator.name}({ ${options(binding, decorator.quote)} })`,
		field(binding, standard),
	]);
	if (!member) {
		return;
	}
	return {
		message: `Add reactive property '${binding.member}: ${binding.type}' to ${target.name}`,
		actions: decorator.edit ? [decorator.edit, member] : [member],
	};
}
