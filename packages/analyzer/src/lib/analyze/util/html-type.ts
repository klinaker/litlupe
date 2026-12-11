import type { CompilerType, LitCompilerOperation } from '../compiler-interface.js';
import type { HtmlAttrTarget } from '../parse/parse-html-data/html-tag.js';

export function htmlType(target: HtmlAttrTarget, operation: LitCompilerOperation): CompilerType {
	if (target.related != null && target.related.length > 0) {
		return operation.unionTypes(target.related.map((target) => htmlType(target, operation)));
	}
	return target.type?.(operation) ?? operation.typeFromSpec(target.typeSpec ?? { kind: 'any' });
}
