import type { CompilerNode, CompilerType } from '../../../analyze/compiler-interface.js';
import type { HtmlAttrTarget } from '../../../analyze/parse/parse-html-data/html-tag.js';
import type { HtmlNodeAttrAssignment } from '../../../analyze/types/html-node/html-node-attr-assignment-types.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';

import { isHtmlMember } from '../../../analyze/parse/parse-html-data/html-tag.js';
import { htmlType } from '../../../analyze/util/html-type.js';
import { inferTypeFromAssignment } from './infer-type-from-assignment.js';

interface Resolution {
	type?: CompilerType;
	unsupported?: string;
}

/** Infer one tag use from sibling bindings; every operand expires with this operation. */
export function resolveGenericComponentType(
	assignment: HtmlNodeAttrAssignment,
	target: HtmlAttrTarget,
	context: RuleModuleContext,
): Resolution | undefined {
	if (!isHtmlMember(target)) {
		return;
	}
	const declaration =
		context.htmlStore.getHtmlTag(assignment.htmlAttr.htmlNode.tagName)?.declaration ??
		target.declaration?.declaration;
	if (!declaration) {
		return;
	}
	const op = context.operation,
		node = op.nodeAt(declaration.node);
	if (!node) {
		return;
	}
	const instance = op.typeAt(node);
	const memberType = (target: HtmlAttrTarget): CompilerType => {
		const symbol = op.property(instance, target.name ?? '');
		// A setter's parameter deliberately overrides its getter's return type.
		const member = target.declaration?.node && op.nodeAt(target.declaration.node);
		return symbol && member && !op.is(member, 'SetAccessor')
			? op.typeOfSymbol(symbol, node)
			: htmlType(target, op);
	};
	const parameters = op.nodes(node, 'typeParameters');
	if (!parameters.length) {
		return;
	}
	const parameterTypes = new Map(parameters.map((parameter) => [op.typeAt(parameter), parameter]));
	// Syntax excludes unrelated native library graphs before any type expansion.
	const names = new Set(parameters.map((parameter) => op.text(op.node(parameter, 'name')!)));
	const relevant = (target: HtmlAttrTarget): boolean => {
		const member =
			target.declaration?.node == null ? undefined : op.nodeAt(target.declaration.node);
		if (!member || target.declaration?.declaration !== declaration) {
			return true;
		}
		const type = op.is(member, 'SetAccessor')
			? op.node(op.nodes(member, 'parameters')[0], 'type')
			: op.node(member, 'type');
		if (!type) {
			return true;
		}
		const visit = (current: CompilerNode): boolean =>
			(op.is(current, 'Identifier') && names.has(op.text(current))) ||
			op.children(current).some(visit);
		return visit(type);
	};
	if (!relevant(target)) {
		return;
	}
	const candidates = assignment.htmlAttr.htmlNode.attributes
		.flatMap((attr) => {
			if (attr.modifier !== '.' || !attr.assignment) {
				return [];
			}
			const target = context.htmlStore.getHtmlAttrTarget(attr);
			if (!target || !isHtmlMember(target) || !relevant(target)) {
				return [];
			}
			const pattern = memberType(target);
			const shape = op.genericShape(pattern);
			const priority =
				shape === 'array' || shape === 'tuple' ? 0 : op.signatures(pattern, 'call').length ? 2 : 1;
			return [{ pattern, source: inferTypeFromAssignment(attr.assignment, op), priority }];
		})
		.sort((a, b) => a.priority - b.priority);
	const bindings = new Map<CompilerType, CompilerType>(),
		priorities = new Map<CompilerType, number>();
	const infer = (
		pattern: CompilerType,
		source: CompilerType,
		priority: number,
		seen = new Map<CompilerType, Set<CompilerType>>(),
	): void => {
		if (!op.references(pattern, [...parameterTypes.keys()]) || seen.get(pattern)?.has(source)) {
			return;
		}
		if (!seen.has(pattern)) {
			seen.set(pattern, new Set());
		}
		seen.get(pattern)!.add(source);
		if (parameterTypes.has(pattern)) {
			const info = op.typeInfo(source);
			if (['any', 'unknown', 'never', 'null', 'undefined'].includes(info.kind)) {
				return;
			}
			if (priorities.has(pattern) && priorities.get(pattern)! < priority) {
				return;
			}
			const previous = bindings.get(pattern);
			bindings.set(
				pattern,
				previous && previous !== source ? op.unionTypes([previous, source]) : source,
			);
			priorities.set(pattern, priority);
			return;
		}
		const shape = op.genericShape(pattern),
			sourceShape = op.genericShape(source);
		if (shape === 'array' || shape === 'tuple') {
			if (sourceShape !== 'array' && sourceShape !== 'tuple') {
				return;
			}
			const a = op.typeArguments(pattern),
				b = op.typeArguments(source);
			if (shape === 'array') {
				b.forEach((child) => infer(a[0], child, priority, seen));
			} else {
				a.forEach((child, i) => {
					if (b[i]) {
						infer(child, b[i], priority, seen);
					}
				});
			}
			return;
		}
		if (op.typeInfo(pattern).kind === 'union') {
			const parts = op.constituents(pattern);
			const sources = op.typeInfo(source).kind === 'union' ? op.constituents(source) : [source];
			const usable = sources.filter(
				(child) => !['null', 'undefined'].includes(op.typeInfo(child).kind),
			);
			const value = usable.length === 1 ? usable[0] : op.unionTypes(usable);
			parts.forEach((child) => infer(child, value, priority, seen));
			return;
		}
		if (op.typeInfo(pattern).kind !== 'object' || op.typeInfo(source).kind !== 'object') {
			return;
		}
		const args = op.typeArguments(pattern),
			sourceArgs = op.typeArguments(source);
		if (args.length && args.length === sourceArgs.length) {
			args.forEach((child, i) => infer(child, sourceArgs[i], priority, seen));
		}
		const signatures = op.signatures(pattern, 'call'),
			sourceSignatures = op.signatures(source, 'call');
		if (signatures[0] && sourceSignatures[0]) {
			const a = op.signatureInfo(signatures[0]),
				b = op.signatureInfo(sourceSignatures[0]);
			a.parameters.forEach((parameter, i) => {
				const an = op.declarations(parameter)[0],
					other = b.parameters[i],
					bn = other && op.declarations(other)[0];
				if (an && bn) {
					infer(op.typeOfSymbol(parameter, an), op.typeOfSymbol(other, bn), priority, seen);
				}
			});
			infer(a.returnType, b.returnType, priority, seen);
		}
		// Avoid traversing unrelated named library leaves such as HTMLElement.
		const info = op.typeInfo(pattern);
		if (info.name && !['__type', '__object'].includes(info.name) && !args.length) {
			return;
		}
		for (const symbol of op.properties(pattern)) {
			const member = op.property(source, op.symbolInfo(symbol).name);
			const an = op.declarations(symbol)[0],
				bn = member && op.declarations(member)[0];
			if (an && bn && member) {
				infer(op.typeOfSymbol(symbol, an), op.typeOfSymbol(member, bn), priority, seen);
			}
		}
	};
	for (const candidate of candidates) {
		infer(candidate.pattern, candidate.source, candidate.priority);
	}
	for (const [type, parameter] of parameterTypes) {
		const constraintNode = op.node(parameter, 'constraint'),
			defaultNode = op.node(parameter, 'default');
		const constraint = constraintNode && op.typeFromTypeNode(constraintNode);
		const inferred = bindings.get(type);
		if (inferred && constraint && !op.isAssignableTo(inferred, constraint)) {
			bindings.set(type, constraint);
		} else if (!inferred) {
			const fallback = defaultNode ? op.typeFromTypeNode(defaultNode) : constraint;
			if (fallback) {
				bindings.set(type, fallback);
			}
		}
	}
	if (!bindings.size) {
		return;
	}
	const result = op.substitute(
		memberType(target),
		[...bindings].map(([parameter, type]) => ({ parameter, type })),
	);
	return result.status === 'supported' ? { type: result.type } : { unsupported: result.reason };
}
