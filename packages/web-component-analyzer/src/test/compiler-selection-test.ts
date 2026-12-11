import { getTypescriptModule, isSimpleType, setTypescriptModule } from 'ts-simple-type';
import current from 'typescript';
import { expect, onTestFinished, test } from 'vitest';

import { analyzeText } from '../analyze/analyze-text.js';
import { createTypeScript6TextOperation } from '../analyze/typescript6-compiler.js';
import { isPropertyRequired } from '../analyze/util/ast-util.js';
import { resolveLocation } from '../analyze/util/compiler-util.js';

const alternate: typeof current = Object.assign(
	Object.create(Object.getPrototypeOf(current)),
	current,
);

test('Alternating compilers preserve required properties and delayed constructor types', () => {
	const previous = getTypescriptModule();
	try {
		const analyses = [alternate, current, alternate, current].map((ts) => {
			// Deliberately leave the other compiler selected, as an independent consumer can.
			const other = ts === alternate ? current : alternate;
			setTypescriptModule(other);
			const text = `
				class MyElement extends HTMLElement {
					required: string;
					optional: string | undefined;
					anything: any;
					constructor() {
						super();
						this.title = "hello";
						this.count = 42;
						this.enabled = true;
					}
				}
				customElements.define("my-element", MyElement);
			`;
			const operation = createTypeScript6TextOperation(text, ts);
			onTestFinished(() => operation.close());
			const result = analyzeText(text, operation);
			expect(getTypescriptModule()).toBe(other);
			return {
				ts,
				operation,
				members: result.results[0].componentDefinitions[0].declaration!.members,
			};
		});

		// Evaluate only after all analyses, with the opposite global compiler each time.
		for (const { ts, operation, members } of analyses) {
			const other = ts === alternate ? current : alternate;
			setTypescriptModule(other);
			for (const [name, required] of [
				['required', true],
				['optional', false],
				['anything', false],
			] as const) {
				const member = members.find((m) => m.propName === name)!;
				expect(isPropertyRequired(resolveLocation(member.node, operation)!, operation)).toBe(
					required,
				);
			}
			for (const [name, kind] of [
				['title', 'STRING'],
				['count', 'NUMBER'],
				['enabled', 'BOOLEAN'],
			] as const) {
				const member = members.find((m) => m.propName === name)!;
				const type = operation.nativeSimpleType(member.type!(operation));
				expect(
					type && isSimpleType(type) && type.kind === kind,
					`${ts.version}: ${name} is ${kind}`,
				).toBeTruthy();
				expect(getTypescriptModule()).toBe(other);
			}
		}
	} finally {
		setTypescriptModule(previous);
	}
});
