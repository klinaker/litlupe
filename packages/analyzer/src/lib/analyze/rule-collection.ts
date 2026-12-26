import type { ComponentDeclaration, ComponentDefinition } from '@litlupe/web-component-analyzer';

import { performance } from 'node:perf_hooks';

import type { LitLupeRuleId } from './litlupe-config.js';
import type { LitLupeContext } from './litlupe-context.js';
import type { HtmlDocument } from './parse/document/text-document/html-document/html-document.js';
import type { HtmlNodeAttr } from './types/html-node/html-node-attr-types.js';
import type { HtmlNode } from './types/html-node/html-node-types.js';
import type { RuleDiagnostic } from './types/rule/rule-diagnostic.js';
import type { RuleModuleContext } from './types/rule/rule-module-context.js';
import type { RuleModule, RuleModuleImplementation } from './types/rule/rule-module.js';

import { isRuleEnabled } from './litlupe-config.js';
import { HtmlNodeKind } from './types/html-node/html-node-types.js';

export interface ReportedRuleDiagnostic {
	source: LitLupeRuleId;
	diagnostic: RuleDiagnostic;
}

export class RuleCollection {
	private rules: RuleModule[] = [];

	push(...rule: RuleModule[]): void {
		this.rules.push(...rule);

		// Sort rules by most important first
		this.rules.sort((ruleA, ruleB) => (getPriorityValue(ruleA) > getPriorityValue(ruleB) ? -1 : 1));
	}

	private invokeRules<VisitFunctionName extends keyof RuleModuleImplementation>(
		functionName: VisitFunctionName,
		parameter: Parameters<NonNullable<RuleModuleImplementation[VisitFunctionName]>>[0],
		report: (diagnostic: ReportedRuleDiagnostic) => void,
		baseContext: LitLupeContext,
	): void {
		let shouldBreak = false;

		const { config, htmlStore, definitionStore, dependencyStore, documentStore, logger } =
			baseContext;

		let currentRuleId: LitLupeRuleId | undefined = undefined;

		const context: RuleModuleContext = {
			operation: baseContext.operation,
			config,
			htmlStore,
			definitionStore,
			dependencyStore,
			documentStore,
			logger,
			file: baseContext.currentFile,
			recordTiming: baseContext.recordTiming,
			report(diagnostic: RuleDiagnostic): void {
				if (currentRuleId != null) {
					report({ diagnostic, source: currentRuleId });
				}
				shouldBreak = true;
			},
			break(): void {
				shouldBreak = true;
			},
		};

		const tracer = baseContext.tracer;
		for (const rule of this.rules) {
			if (baseContext.isCancellationRequested) {
				return;
			}
			if (isRuleEnabled(context.config, rule.id)) {
				const func = rule[functionName];
				if (func != null) {
					currentRuleId = rule.id;

					if (tracer) {
						const start = performance.now();
						try {
							func(parameter as any, context);
						} finally {
							tracer.recordRuleTiming(rule.id, performance.now() - start);
						}
					} else {
						func(parameter as any, context);
					}
				}
			}

			if (shouldBreak) {
				break;
			}
		}
	}

	getDiagnosticsFromDeclaration(
		declaration: ComponentDeclaration,
		baseContext: LitLupeContext,
	): ReportedRuleDiagnostic[] {
		const file = baseContext.currentFile;

		const diagnostics: ReportedRuleDiagnostic[] = [];

		this.invokeRules(
			'visitComponentDeclaration',
			declaration,
			(d) => diagnostics.push(d),
			baseContext,
		);

		for (const member of declaration.members) {
			// Members parsed from plain block comments may not have a backing AST node.
			if (member.node != null && member.node.fileName === file.fileName) {
				this.invokeRules('visitComponentMember', member, (d) => diagnostics.push(d), baseContext);
			}
		}

		return diagnostics;
	}

	getDiagnosticsFromDefinition(
		definition: ComponentDefinition,
		baseContext: LitLupeContext,
	): ReportedRuleDiagnostic[] {
		const file = baseContext.currentFile;

		const diagnostics: ReportedRuleDiagnostic[] = [];

		if (definition.sourceFile.fileName === file.fileName) {
			this.invokeRules(
				'visitComponentDefinition',
				definition,
				(d) => diagnostics.push(d),
				baseContext,
			);
		}

		return diagnostics;
	}

	getDiagnosticsFromDocument(
		htmlDocument: HtmlDocument,
		baseContext: LitLupeContext,
	): ReportedRuleDiagnostic[] {
		const diagnostics: ReportedRuleDiagnostic[] = [];

		const iterateNodes = (nodes: HtmlNode[]) => {
			for (const childNode of nodes) {
				if (baseContext.isCancellationRequested) {
					return;
				}
				// Don't check SVG yet. We don't yet have all the data for it, and it hasn't been tested fully.
				if (childNode.suppressDiagnostics || childNode.kind === HtmlNodeKind.SVG) {
					continue;
				}

				this.invokeRules('visitHtmlNode', childNode, (d) => diagnostics.push(d), baseContext);

				const iterateAttrs = (attrs: HtmlNodeAttr[]) => {
					for (const attr of attrs) {
						if (baseContext.isCancellationRequested) {
							return;
						}
						this.invokeRules('visitHtmlAttribute', attr, (d) => diagnostics.push(d), baseContext);

						if (attr.assignment != null) {
							this.invokeRules(
								'visitHtmlAssignment',
								attr.assignment,
								(d) => diagnostics.push(d),
								baseContext,
							);
						}
					}
				};

				iterateAttrs(childNode.attributes);

				iterateNodes(childNode.children);
			}
		};

		iterateNodes(htmlDocument.rootNodes);

		return diagnostics;
	}
}

function getPriorityValue(rule: RuleModule): number {
	if (rule.meta?.priority != null) {
		switch (rule.meta?.priority) {
			case 'low':
				return 0;
			case 'medium':
				return 1;
			case 'high':
				return 2;
		}
	}

	return 0;
}
