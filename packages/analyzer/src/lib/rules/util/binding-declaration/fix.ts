import type { HtmlNodeAttr } from '../../../analyze/types/html-node/html-node-attr-types.js';
import type { RuleFix } from '../../../analyze/types/rule/rule-fix.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';
import type { Binding } from './binding.js';
import type { Target } from './target.js';

import { bindingAt, conflictingUse, projectFiles } from './binding.js';
import { change, converter, indentAt, insertMember, newline } from './edits.js';
import { reactiveProperty } from './reactive-property.js';
import { hasSubclassField, targetFor } from './target.js';

// customElements.define reads callbacks on the prototype, which has no private fields.
const lifecycleCallbacks = new Set([
	'connectedCallback',
	'disconnectedCallback',
	'connectedMoveCallback',
	'adoptedCallback',
	'attributeChangedCallback',
	'formAssociatedCallback',
	'formDisabledCallback',
	'formResetCallback',
	'formStateRestoreCallback',
]);

function accessors(target: Target, { property, member, type }: Binding): RuleFix | undefined {
	if (!property || target.style !== 'plain' || lifecycleCallbacks.has(member)) {
		return;
	}
	const { operation: op, node } = target;
	const fieldType = `${type} | undefined`;
	const annotation = /\.[cm]?tsx?$/.test(target.file.fileName) ? `: ${fieldType}` : '';
	// Field initializers can already read or write this property.
	const edit = insertMember(target, (indent) => [
		...(annotation ? [] : [`/** @type {${fieldType}} */`]),
		`#${member}${annotation};`,
		'',
		`get ${member}() {`,
		`${indent}return this.#${member};`,
		'}',
		'',
		`set ${member}(value${annotation}) {`,
		`${indent}this.#${member} = value;`,
		'}',
		...(op.nodes(node, 'members').length ? [''] : []),
	]);
	if (!edit) {
		return;
	}
	return {
		message: `Add getter and setter '${member}: ${type}' to ${target.name}`,
		actions: [edit],
	};
}

function documentBinding(target: Target, binding: Binding): RuleFix | undefined {
	const { node, operation: op } = target;
	if (
		op.decorators(node).length ||
		op.nodes(node, 'members').some((member) => op.decorators(member).length)
	) {
		return;
	}
	const tag = `@${binding.property ? 'prop' : 'attr'} {${converter(binding.type)}} ${binding.name}`;
	const comment = attachedComment(target);
	const edit = comment ? appendTag(target, comment, tag) : createComment(target, tag);
	if (!edit) {
		return;
	}
	return {
		message: `Document ${binding.property ? 'property' : 'attribute'} '${binding.name}: ${binding.type}' on ${target.name}`,
		actions: [edit],
	};
}

function createComment(target: Target, tag: string) {
	const { text } = target.file;
	const start = target.operation.start(target.node);
	const indent = indentAt(text, start);
	const nl = newline(text);
	const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
	// A block on the preceding statement's line would be its trailing comment.
	const comment = `/**${nl}${indent} * ${tag}${nl}${indent} */${nl}${indent}`;
	if (!line.trim()) {
		return change(target, start, comment);
	}
	const beforeSpaces = start - line.length + line.trimEnd().length;
	return change(target, beforeSpaces, nl + indent + comment, start);
}

function attachedComment({ declaration, operation: op, node, file }: Target) {
	const doc = declaration.jsDoc;
	if (
		doc?.tags?.length &&
		doc.tags.every((t) => ['license', 'copyright', 'fileoverview'].includes(t.tag))
	) {
		return;
	}
	// Ordinary block comments have no JSDoc node. Only extend one the analyzer recognized by its tags.
	return (
		doc?.node ??
		(doc?.tags?.length ? op.leadingComments(file.text, op.fullStart(node))[0] : undefined)
	);
}

function appendTag(target: Target, { start, end }: { start: number; end: number }, tag: string) {
	const { text } = target.file;
	const comment = text.slice(start, end);
	if (!comment.startsWith('/*') || !comment.endsWith('*/')) {
		return;
	}
	const nl = newline(text);
	const indent = indentAt(text, start);
	const close = comment.lastIndexOf('\n') + 1;
	const prefix = comment.slice(close, -2);
	if (close && !prefix.trim()) {
		return change(target, start + close, `${prefix}* ${tag}${nl}`);
	}
	const content = comment.slice(0, -2).trimEnd();
	return change(target, start + content.length, `${nl}${indent} * ${tag}${nl}${indent} `, end - 2);
}

export function declarationFixes(attr: HtmlNodeAttr, context: RuleModuleContext): RuleFix[] {
	const binding = bindingAt(attr, context);
	if (!binding) {
		return [];
	}
	const tag = attr.htmlNode.tagName;
	const target = targetFor(tag, binding, context);
	if (!target) {
		return [];
	}
	const fix =
		target.style === 'lit' ? reactiveProperty(target, binding) : documentBinding(target, binding);
	if (!fix) {
		return [];
	}
	let implementation = accessors(target, binding);
	for (const file of projectFiles(context.operation)) {
		if (conflictingUse(tag, binding, file, context)) {
			return [];
		}
		if (implementation && hasSubclassField(file, binding.member, target)) {
			implementation = undefined;
		}
	}
	return implementation ? [implementation, fix] : [fix];
}
