import type { SimpleType } from 'ts-simple-type';

import { isAssignableToType, typeToString } from 'ts-simple-type';
import { expect } from 'vitest';

import type {
	ComponentMember,
	ComponentMemberProperty,
} from '../../analyze/types/features/component-member.js';
import type { TypeScript6CompilerOperation } from '../../analyze/typescript6-compiler.js';

import { arrayDefined } from '../../analyze/util/array-util.js';

export function assertHasMembers(
	actualMembers: ComponentMember[],
	expectedMembers: (Omit<Partial<ComponentMember>, 'type' | 'meta'> & {
		type?: () => SimpleType;
		meta?: unknown;
	})[],
	operation?: TypeScript6CompilerOperation,
): void {
	expect(actualMembers.length).toBe(expectedMembers.length);

	for (const expectedMember of expectedMembers) {
		const matchedMembers = actualMembers.filter(
			(member) =>
				expectedMember.kind === member.kind &&
				expectedMember.attrName === member.attrName &&
				expectedMember.propName === member.propName,
		);

		expect(
			matchedMembers.length,
			`Couldn't find a member with kind: ${expectedMember.kind}, attrName: ${expectedMember.attrName} and propName: ${expectedMember.propName}`,
		).toBe(1);

		const actualMember = matchedMembers[0];

		const name = expectedMember.propName || expectedMember.attrName;

		if ('attrName' in expectedMember) {
			expect(actualMember.attrName, 'Attribute names are not the same').toBe(
				expectedMember.attrName,
			);
		}
		if ('propName' in expectedMember) {
			expect(actualMember.propName, 'Property names are not the same').toBe(
				expectedMember.propName,
			);
		}
		if ('default' in expectedMember) {
			expect(actualMember.default, `Default value for ${name} doesn't match`).toEqual(
				expectedMember.default,
			);
		}
		if ('visibility' in expectedMember) {
			expect(actualMember.visibility, `Visibility for ${name} doesn't match`).toBe(
				expectedMember.visibility,
			);
		}
		if ('reflect' in expectedMember) {
			expect(actualMember.reflect, `Reflect for ${name} doesn't match`).toBe(
				expectedMember.reflect,
			);
		}
		if ('required' in expectedMember) {
			expect(actualMember.required, `Required for ${name} doesn't match`).toBe(
				expectedMember.required,
			);
		}
		if ('deprecated' in expectedMember) {
			expect(actualMember.deprecated, `Deprecated for ${name} doesn't match`).toBe(
				expectedMember.deprecated,
			);
		}
		if ('typeHint' in expectedMember) {
			expect(actualMember.typeHint, `TypeHint for ${name} doesn't match`).toBe(
				expectedMember.typeHint,
			);
		}
		if ('jsDoc' in expectedMember) {
			expect(actualMember?.jsDoc?.description, `JSDoc for ${name} doesn't match`).toBe(
				expectedMember?.jsDoc?.description,
			);
		}
		if ('meta' in expectedMember) {
			const metaWithoutNode = { ...actualMember?.meta };
			delete metaWithoutNode.node;
			if (typeof metaWithoutNode.type === 'object') {
				(metaWithoutNode as { type?: unknown }).type = operation!.nativeSimpleType(
					operation!.typeFromSpec(metaWithoutNode.type),
				);
			}
			expect(metaWithoutNode, `Meta for ${name} doesn't match`).toEqual(expectedMember?.meta);
		}

		if ('type' in expectedMember) {
			expect(typeof actualMember.type).toBe(typeof expectedMember.type);

			if (expectedMember.type != null && actualMember.type != null) {
				if (operation == null) {
					throw new Error('Type checker is not given to assert util!');
				}
				const checker = operation.nativeChecker();
				const typeA = operation.nativeSimpleType(actualMember.type(operation));
				const typeB = expectedMember.type();
				expect(
					isAssignableToType(typeA, typeB, checker),
					`Type for ${name} doesn't match: ${typeToString(typeA, checker)} === ${typeToString(typeB, checker)}`,
				).toBeTruthy();
			}
		}
	}
}

export function getComponentProp(
	members: ComponentMember[],
	propName: string,
): ComponentMemberProperty | undefined {
	return members.find((member) => member.kind === 'property' && member.propName === propName) as
		| ComponentMemberProperty
		| undefined;
}

export function getAttributeNames(members: ComponentMember[]): string[] {
	return arrayDefined(
		members.map((member) => ('attrName' in member ? member.attrName : undefined)),
	);
}

export function getPropertyNames(members: ComponentMember[]): string[] {
	return arrayDefined(
		members.map((member) => (member.kind === 'property' ? member.propName : undefined)),
	);
}
