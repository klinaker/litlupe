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
