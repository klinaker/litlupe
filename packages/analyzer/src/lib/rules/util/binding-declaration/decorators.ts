import type { CompilerNode, LitCompilerOperation } from '../../../analyze/compiler-interface.js';
import type { Target } from './target.js';

import { change, indentAt, newline } from './edits.js';
import { resolvedDeclaration } from './target.js';

interface DecoratorImport {
	specifier: CompilerNode;
	statement: CompilerNode;
	bindings: CompilerNode;
	local: string;
	moduleName: string;
	quote: string;
}

const decorators =
	/^(?:lit|lit-element|@lit\/reactive-element)\/decorators(?:\/(?:custom-element|property|state))?\.js$/;

function* namedImports({ operation: op, node }: Target) {
	for (const statement of op.nodes(op.file(node), 'statements')) {
		if (!op.is(statement, 'ImportDeclaration')) {
			continue;
		}
		const source = op.node(statement, 'moduleSpecifier')!;
		const moduleName = String(op.value(source, 'text'));
		const clause = op.node(statement, 'importClause');
		const bindings = clause && op.node(clause, 'namedBindings');
		if (!bindings || !decorators.test(moduleName)) {
			continue;
		}
		for (const specifier of op.nodes(bindings, 'elements')) {
			const name = op.node(specifier, 'name')!;
			yield {
				statement,
				bindings,
				specifier,
				moduleName,
				exported: op.text(op.node(specifier, 'propertyName') ?? name),
				local: op.text(name),
				quote: op.text(source)[0],
			};
		}
	}
}

function validImport(entry: DecoratorImport, target: Target): boolean {
	const { operation: op, node } = target;
	const symbol = op.resolveName?.(entry.local, node);
	if (!symbol || !op.symbolInfo(symbol).isAlias) {
		return false;
	}
	const id = op.node(entry.specifier, 'name')!;
	const decl = resolvedDeclaration(op, id);
	return (
		decl != null &&
		/[/\\]node_modules[/\\](?:@lit[/\\]reactive-element|lit|lit-element)[/\\]/.test(
			op.location(decl).fileName,
		)
	);
}

function decoratorName(decorator: CompilerNode, op: LitCompilerOperation) {
	const call = op.node(decorator, 'expression')!;
	const name = op.node(call, 'expression');
	return name && op.is(call, 'CallExpression') ? op.text(name) : undefined;
}

function isPublic(member: CompilerNode, op: LitCompilerOperation) {
	return !op.modifiers(member).some((m) => ['Private', 'Protected', 'Static'].includes(m));
}

function reactiveMembers(
	target: Target,
	property: string | undefined,
	state: string | undefined,
	standard: boolean,
) {
	const { node, operation: op } = target;
	let after: CompilerNode | undefined;
	for (const member of op.nodes(node, 'members')) {
		const decorators = op.decorators(member);
		if (!decorators.length) {
			continue;
		}
		const name = decoratorName(decorators[0], op);
		if (!name || decorators.length !== 1 || ![property, state].includes(name)) {
			return;
		}
		const accessor = op.nodes(member, 'modifiers').some((m) => op.is(m, 'AccessorKeyword'));
		if (!op.is(member, 'PropertyDeclaration') || accessor !== standard) {
			return;
		}
		if (name === property && isPublic(member, op)) {
			after = member;
		}
	}
	return { after };
}

function addImport(target: Target, entry: DecoratorImport) {
	const {
		operation: op,
		file: { text },
	} = target;
	const { bindings, moduleName, quote, statement } = entry;
	const nl = newline(text);
	if (moduleName.endsWith('/decorators.js')) {
		const last = op.nodes(bindings, 'elements').at(-1)!;
		const separator = op.text(bindings).includes('\n') ? nl + indentAt(text, op.start(last)) : ' ';
		return change(target, op.start(last), `property,${separator}`);
	}
	const path = moduleName.replace('/custom-element.js', '/property.js');
	const semi = op.text(statement).endsWith(';') ? ';' : '';
	return change(
		target,
		op.start(statement),
		`import { property } from ${quote}${path}${quote}${semi}${nl}${indentAt(text, op.start(statement))}`,
	);
}

function decoratorImports(target: Target) {
	const imports = new Map<string, DecoratorImport>();
	for (const entry of namedImports(target)) {
		if (!['customElement', 'property', 'state'].includes(entry.exported)) {
			continue;
		}
		if (
			entry.local !== entry.exported &&
			['customElement', 'property', 'state', 'internalProperty'].includes(entry.local)
		) {
			return;
		}
		if (imports.has(entry.exported) || !validImport(entry, target)) {
			return;
		}
		imports.set(entry.exported, entry);
	}
	const registration = imports.get('customElement');
	const decorators = target.operation.decorators(target.node);
	if (
		decorators.some(
			(d) => !registration || decoratorName(d, target.operation) !== registration.local,
		)
	) {
		return;
	}
	return {
		registration,
		decorated: decorators.length > 0,
		property: imports.get('property'),
		state: imports.get('state')?.local,
	};
}

export function propertyDecorator(target: Target, standard: boolean) {
	const { operation: op, node } = target;
	const imports = decoratorImports(target);
	if (!imports) {
		return;
	}
	const { registration, property, state, decorated } = imports;
	const placement = reactiveMembers(target, property?.local, state, standard);
	if (!placement || (!placement.after && !decorated)) {
		return;
	}
	if (property) {
		return { name: property.local, quote: property.quote, ...placement, edit: undefined };
	}
	// A new import would shadow ambient uses throughout this module.
	if (!registration || op.resolveName?.('property', node, true)) {
		return;
	}
	return {
		name: 'property',
		quote: registration.quote,
		...placement,
		edit: addImport(target, registration),
	};
}
