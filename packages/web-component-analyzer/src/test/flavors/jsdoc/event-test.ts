import type { SimpleType } from 'ts-simple-type';

import { isAssignableToSimpleTypeKind, isAssignableToType, typeToString } from 'ts-simple-type';
import { expect } from 'vitest';

import { getLibTypeWithName } from '../../../analyze/util/type-util.js';
import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('jsdoc: Discovers custom events with @fires', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @fires my-event - This is a comment
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { events } = result.componentDefinitions[0].declaration!;

	expect(events.length).toBe(1);
	expect(events[0].name).toBe('my-event');
	expect(events[0].jsDoc?.description).toBe('This is a comment');
});

tsTest('jsdoc: Discovers the detail type of custom events with @fires', () => {
	const {
		operation,
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @fires {string} my-event
	 * @fires my-second-event {number}
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { events } = result.componentDefinitions[0].declaration!;
	const myEvent = events.find((e) => e.name === 'my-event')!;
	const mySecondEvent = events.find((e) => e.name === 'my-second-event')!;
	expect(
		isAssignableToSimpleTypeKind(
			operation.nativeSimpleType(myEvent.type!(operation)) as SimpleType,
			'STRING',
		),
	).toBeTruthy();
	expect(
		isAssignableToSimpleTypeKind(
			operation.nativeSimpleType(mySecondEvent.type!(operation)) as SimpleType,
			'NUMBER',
		),
	).toBeTruthy();
});

tsTest('jsdoc: Discovers events declared with @fires that includes extra jsdoc information', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule(`
	/**
	 * @element
	 * @fires InputSwitch#[CustomEvent]input-switch-check-changed Fires when check property changes
	 */
	 class MyElement extends HTMLElement {
	 }
	 `);

	const { events } = result.componentDefinitions[0].declaration!;

	expect(events.length).toBe(1);
	expect(events[0].name).toBe('input-switch-check-changed');
	expect(events[0].jsDoc?.description).toBe('Fires when check property changes');
});

tsTest('jsdoc: Discovers and correctly parses event types', () => {
	const {
		operation,
		results: [result],
		program,
	} = analyzeTextWithCurrentTsModule({
		includeLib: true,
		fileName: 'file.ts',
		text: `
	/**
	 * @element
	 * @fires {MouseEvent} mouse-move
	 * @fires {CustomEvent} custom-event-1
	 * @fires {CustomEvent<string>} custom-event-2
	 * @fires {Event} my-event
	 */
	 class MyElement extends HTMLElement {
	 }
	 `,
	});

	const { events } = result.componentDefinitions[0].declaration!;

	const assertEvent = (name: string, typeName: string, type: SimpleType) => {
		const event = events.find((e) => e.name === name);
		if (event == null) {
			expect.fail(`Couldn't find event with name: ${name}`);
			return;
		}

		//console.log(event.type());
		expect(
			typeToString(
				operation.nativeSimpleType(event.type!(operation)) as SimpleType,
				program.getTypeChecker(),
			),
		).toBe(typeName);
		expect(
			isAssignableToType(type, operation.nativeSimpleType(event.type!(operation)), program),
		).toBeTruthy();
	};

	expect(events.length).toBe(4);

	assertEvent(
		'mouse-move',
		'MouseEvent',
		operation.nativeSimpleType(getLibTypeWithName('MouseEvent', { compiler: operation })!),
	);
	assertEvent(
		'custom-event-1',
		'CustomEvent',
		operation.nativeSimpleType(getLibTypeWithName('CustomEvent', { compiler: operation })!),
	);
	assertEvent(
		'custom-event-2',
		'CustomEvent<string>',
		operation.nativeSimpleType(getLibTypeWithName('CustomEvent', { compiler: operation })!),
	);
	assertEvent(
		'my-event',
		'Event',
		operation.nativeSimpleType(getLibTypeWithName('Event', { compiler: operation })!),
	);
});
