import type { ComponentDeclaration, ComponentDefinition } from '@litlupe/web-component-analyzer';

import type {
	CompilerFileInfo,
	CompilerNode,
	CompilerLocation,
	CompilerSymbol,
	LitCompilerOperation,
} from '../../../analyze/compiler-interface.js';
import type { RuleModuleContext } from '../../../analyze/types/rule/rule-module-context.js';
import type { Binding } from './binding.js';

import { projectSource } from './binding.js';

export interface Target {
	file: CompilerFileInfo;
	node: CompilerNode;
	name: string;
	declaration: ComponentDeclaration;
	style: 'lit' | 'plain';
	operation: LitCompilerOperation;
}

function sameNode(a: CompilerLocation | undefined, b: CompilerLocation): boolean {
	return a?.fileName === b.fileName && a.start === b.start && a.end === b.end;
}

// Augmentations can corroborate an owner, but cannot supply a missing constructor.
function pointsTo(
	definition: ComponentDefinition,
	owner: CompilerLocation,
	op: LitCompilerOperation,
) {
	const { declaration, registrationNodes = [] } = definition;
	if (
		!declaration ||
		!sameNode(declaration.node, owner) ||
		Array.from(declaration.declarationNodes).some((node) => !sameNode(node, owner))
	) {
		return false;
	}
	return registrationNodes.every((location) => {
		const id = location && op.nodeAt(location);
		const declaration = id && registeredDeclaration(op, id);
		return declaration != null && sameNode(op.location(declaration), owner);
	});
}

function registeredDeclaration(op: LitCompilerOperation, id: CompilerNode) {
	const parent = op.parent(id);
	if (!parent) {
		return;
	}
	// Decorator discovery records the class name itself.
	if (op.is(parent, 'ClassDeclaration')) {
		return parent;
	}
	const qualified = op.is(parent, 'PropertyAccessExpression');
	const call = qualified ? op.parent(parent) : parent;
	if (!call || !isRegistryCall(op, call)) {
		return;
	}
	return resolvedDeclaration(op, qualified ? parent : id);
}

// Discovery also recognizes local lookalikes of customElements.define by name.
function isRegistryCall(op: LitCompilerOperation, call: CompilerNode) {
	const define = op.node(call, 'expression')!;
	const registry = op.node(define, 'expression');
	const symbol = registry && op.symbolAt(registry);
	const declaration = symbol && op.declarations(symbol)[0];
	return declaration && op.fileInfo(op.file(declaration)).isDefaultLibrary;
}

function registeredClass(tag: string, { definitionStore, operation }: RuleModuleContext) {
	const candidates = definitionStore.getDefinitionsForTagName(tag);
	const owner = candidates.find((d) => d.hasRegistration)?.declaration;
	if (!owner) {
		return;
	}
	for (const definition of candidates) {
		if (!pointsTo(definition, owner.node, operation)) {
			return;
		}
		if (definition.hasRegistration) {
			const source = operation.sourceFile(definition.sourceFile.fileName);
			if (!source || !projectSource(operation.fileInfo(source))) {
				return;
			}
		}
	}
	return owner;
}

export function resolvedDeclaration(op: LitCompilerOperation, id: CompilerNode) {
	const symbol = valueSymbol(op, id);
	return symbol && op.declarations(symbol)[0];
}

function valueSymbol(op: LitCompilerOperation, id: CompilerNode): CompilerSymbol | undefined {
	// The exported class symbol alone loses the namespace import's type-only flag.
	// A genuine globalThis qualifier has a symbol but no declaration of its own.
	if (op.is(id, 'PropertyAccessExpression') && !valueSymbol(op, op.node(id, 'expression')!)) {
		return;
	}
	const symbol = op.symbolAt(id);
	if (!symbol || !op.symbolInfo(symbol).isAlias) {
		return symbol;
	}
	const imports = op.declarations(symbol);
	if (imports.length !== 1) {
		return;
	}
	// A specifier or its containing import clause can be type-only.
	let current: CompilerNode | undefined = imports[0];
	while (current && !op.is(current, 'ImportDeclaration')) {
		if (op.value(current, 'isTypeOnly')) {
			return;
		}
		current = op.parent(current);
	}
	return op.aliasedSymbol(symbol);
}

function baseClass(op: LitCompilerOperation, node: CompilerNode) {
	const clause = op
		.nodes(node, 'heritageClauses')
		.find((c) => op.value(c, 'token') === 'ExtendsKeyword');
	const type = clause && op.nodes(clause, 'types')[0];
	const expr = type && op.node(type, 'expression');
	if (expr && (op.is(expr, 'Identifier') || op.is(expr, 'PropertyAccessExpression'))) {
		return resolvedDeclaration(op, expr);
	}
	return;
}

function hasCollision(node: CompilerNode, member: string, op: LitCompilerOperation): boolean {
	return op.nodes(node, 'members').some((item) => {
		const id = op.node(item, 'name');
		if (!id) {
			return false;
		}
		const name = String(op.value(id, 'text') ?? op.text(id)).replace(/^#/, '');
		return (
			op.is(id, 'ComputedPropertyName') ||
			name.toLowerCase() === member.toLowerCase() ||
			(name === 'properties' && op.modifiers(item).includes('Static'))
		);
	});
}

function baseStyle(
	node: CompilerNode,
	file: CompilerFileInfo,
	op: LitCompilerOperation,
): Target['style'] | undefined {
	const id = op.node(node, 'name');
	if (!id) {
		return;
	}
	if (op.text(id) === 'HTMLElement' && file.isDefaultLibrary) {
		return 'plain';
	}
	if (
		op.text(id) === 'LitElement' &&
		/[/\\]node_modules[/\\](lit-element|lit)[/\\]/.test(file.fileName)
	) {
		return 'lit';
	}
	return;
}

function classStyle(
	node: CompilerNode,
	member: string,
	op: LitCompilerOperation,
): Target['style'] | undefined {
	const seen = new Set<CompilerNode>();
	let current: CompilerNode | undefined = node;
	while (current && !seen.has(current)) {
		seen.add(current);
		const file = op.fileInfo(op.file(current));
		if (!projectSource(file)) {
			return current === node ? undefined : baseStyle(current, file, op);
		}
		if (!op.is(current, 'ClassDeclaration') || hasCollision(current, member, op)) {
			return;
		}
		current = baseClass(op, current);
	}
	return;
}

function existingContract(owner: ComponentDeclaration, binding: Binding) {
	const names = [binding.name.toLowerCase(), binding.member.toLowerCase()];
	return owner.members.some((m) =>
		[m.propName, m.attrName].some((n) => n != null && names.includes(n.toLowerCase())),
	);
}

export function targetFor(
	tag: string,
	binding: Binding,
	context: RuleModuleContext,
): Target | undefined {
	const { operation: op } = context;
	const declaration = registeredClass(tag, context);
	if (!declaration || existingContract(declaration, binding)) {
		return;
	}
	const node = op.nodeAt(declaration.node);
	if (!node || !op.is(node, 'ClassDeclaration') || !op.is(op.parent(node)!, 'SourceFile')) {
		return;
	}
	const id = op.node(node, 'name');
	if (
		!id ||
		op.nodes(node, 'modifiers').some((m) => op.is(m, 'DeclareKeyword')) ||
		op.property(op.typeAt(id), binding.member)
	) {
		return;
	}
	const file = op.fileInfo(op.file(node));
	const style = classStyle(node, binding.member, op);
	if (!style) {
		return;
	}
	return {
		node,
		file,
		name: op.text(id),
		declaration,
		style,
		operation: op,
	};
}
