import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { CompilerNode } from '../../compiler-interface.js';
import type { DefinitionNodeResult } from '../analyzer-flavor.js';

import { getInterfaceKeys } from '../../util/ast-util.js';
import { resolveNodeValue } from '../../util/resolve-node-value.js';

/**
 * Visits custom element definitions.
 * @param node
 * @param compiler
 * @param checker
 */
export function discoverDefinitions(
	node: CompilerNode,
	{ compiler, cache }: AnalyzerVisitContext,
): DefinitionNodeResult[] | undefined {
	if (compiler.is(node, 'CallExpression')) {
		const call = compiler.node(node, 'expression')!;
		if (
			!compiler.is(call, 'PropertyAccessExpression') ||
			compiler.value(compiler.node(call, 'name')!, 'escapedText') !== 'define'
		) {
			return;
		}

		let registry = compiler.node(call, 'expression')!;
		if (compiler.is(registry, 'PropertyAccessExpression')) {
			const receiver = compiler.node(registry, 'expression')!;
			if (!compiler.is(receiver, 'Identifier')) {
				return;
			}
			const name = compiler.value(receiver, 'escapedText');
			if (name !== 'window' && name !== 'globalThis') {
				return;
			}
			registry = compiler.node(registry, 'name')!;
		}
		if (
			!compiler.is(registry, 'Identifier') ||
			compiler.value(registry, 'escapedText') !== 'customElements'
		) {
			return;
		}

		const [name, constructor] = compiler.nodes(node, 'arguments');
		const resolved = resolveNodeValue(name, { compiler, strict: true });
		if (typeof resolved?.value !== 'string' || constructor == null) {
			cache.hasUnresolvedDefinitions = true;
			return;
		}

		// A factory call can register a known name even when we cannot find its class.
		const registration: DefinitionNodeResult = {
			tagName: resolved.value,
			tagNameNode: resolved.node,
			isRegistration: true,
		};
		if (compiler.is(constructor, 'Identifier')) {
			registration.identifierNode = constructor;
		} else if (compiler.is(constructor, 'PropertyAccessExpression')) {
			registration.identifierNode = compiler.node(constructor, 'name');
		} else if (
			compiler.is(constructor, 'ClassLike') ||
			compiler.is(constructor, 'InterfaceDeclaration')
		) {
			registration.declarationNode = constructor;
		}
		return [registration];
	}

	// interface HTMLElementTagNameMap { "my-button": MyButton; }
	if (
		compiler.is(node, 'InterfaceDeclaration') &&
		['HTMLElementTagNameMap', 'ElementTagNameMap'].includes(
			String(compiler.value(compiler.node(node, 'name')!, 'text')),
		)
	) {
		const extensions = getInterfaceKeys(node, { compiler });
		return extensions.map(({ key, keyNode, identifier, declaration }) => ({
			tagName: key,
			tagNameNode: keyNode,
			identifierNode: identifier,
			declarationNode: declaration,
		}));
	}

	return undefined;
}
