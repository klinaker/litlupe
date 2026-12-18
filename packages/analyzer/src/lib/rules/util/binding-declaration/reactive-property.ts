import type { RuleFix } from '../../../analyze/types/rule/rule-fix.js';
import type { Binding } from './binding.js';
import type { Target } from './target.js';

import { propertyDecorator } from './decorators.js';
import { converter, insertMember } from './edits.js';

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
	const member = insertMember(
		target,
		() => [
			`@${decorator.name}({ ${options(binding, decorator.quote)} })`,
			field(binding, standard),
		],
		decorator.after,
	);
	if (!member) {
		return;
	}
	return {
		message: `Add reactive property '${binding.member}: ${binding.type}' to ${target.name}`,
		actions: decorator.edit ? [decorator.edit, member] : [member],
	};
}
