import type { SimpleType } from 'ts-simple-type';

import { typeToString } from 'ts-simple-type';
import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('Correctly discovers dispatched events and corresponding event types', () => {
	const {
		operation,
		results: [result],
		program,
	} = analyzeTextWithCurrentTsModule({
		includeLib: true,
		fileName: 'test.d.ts',
		text: `
		class MyElement extends HTMLElement {
			myMethod() {
				this.dispatchEvent(new CustomEvent("my-event"));
				this.dispatchEvent(new CustomEvent("my-event-2",  {detail: "foobar"}));
				this.dispatchEvent(new CustomEvent<number>("my-event-3"));
				this.dispatchEvent(new MouseEvent("my-event-4"));
				this.dispatchEvent(new Event("my-event-5"));
			}
		}
		customElements.define("my-element", MyElement);
	 `,
	});

	const { events } = result.componentDefinitions[0].declaration!;

	const assertEvent = (name: string, typeName: string) => {
		const event = events.find((e) => e.name === name);
		if (event == null) {
			expect.fail(`Couldn't find event with name: ${name}`);
			return;
		}

		expect(
			typeToString(
				operation.nativeSimpleType(event.type!(operation)) as SimpleType,
				program.getTypeChecker(),
			),
		).toBe(typeName);
	};

	expect(events.length).toBe(5);

	assertEvent('my-event', 'CustomEvent<unknown>');
	assertEvent('my-event-2', 'CustomEvent<string>');
	assertEvent('my-event-3', 'CustomEvent<number>');
	assertEvent('my-event-4', 'MouseEvent');
	assertEvent('my-event-5', 'Event');
});
