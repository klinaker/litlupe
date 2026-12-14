import type { AnalyzerVisitContext } from '../../analyzer-visit-context.js';
import type { PriorityKind } from '../../flavors/analyzer-flavor.js';
import type {
	ComponentMember,
	ComponentMemberAttribute,
	ComponentMemberProperty,
} from '../../types/features/component-member.js';

import { resolveLocation } from '../../util/compiler-util.js';
import { mergeJsDoc, mergeModifiers } from './merge-util.js';

const priorityValueMap: Record<PriorityKind, number> = {
	low: 0,
	medium: 1,
	high: 2,
};

interface MergeMap {
	props: Map<string, ComponentMemberProperty>;
	attrs: Map<string, ComponentMemberAttribute>;
}

/**
 * Merges multiple members based on priority
 * @param members
 * @param context
 */
export function mergeMembers(
	members: ComponentMember[],
	context: AnalyzerVisitContext,
): ComponentMember[] {
	// Start merging by sorting member results from high to low priority.
	members = [...members].sort(
		(a, b) => priorityValueMap[b.priority || 'low'] - priorityValueMap[a.priority || 'low'],
	);

	// Keep track of merged props and merged attributes
	// These are stored in maps for speed, because we are going to lookup a member per each memberResult
	const mergeMap: MergeMap = {
		props: new Map<string, ComponentMemberProperty>(),
		attrs: new Map<string, ComponentMemberAttribute>(),
	};

	// Merge all members one by one adding them to the merge map
	for (const member of members) {
		// Find a member that is similar to this member
		const mergeableMember = findMemberToMerge(member, mergeMap);
		let newMember: ComponentMember | undefined = undefined;

		// observedAttributes supplies names without types. A read-only property
		// can expose a parsed value without defining the attribute's input type.
		if (
			mergeableMember == null ||
			(member.kind === 'attribute' && !member.type && mergeableMember.modifiers?.has('readonly')) ||
			(mergeableMember.kind === 'attribute' &&
				!mergeableMember.type &&
				member.modifiers?.has('readonly'))
		) {
			// No mergeable member was found, so just add this to the map
			newMember = member;
		} else {
			// Remove "member" and "mergeableMember" from the merge map
			// We are going to merge those and add the result to the merge map again
			clearMergeMapWithMember(mergeableMember, mergeMap);
			clearMergeMapWithMember(member, mergeMap);

			newMember = mergeMemberIntoMember(mergeableMember, member, context.compiler);
		}

		// Add to merge map
		switch (newMember.kind) {
			case 'attribute':
				mergeMap.attrs.set(newMember.attrName, newMember);
				break;
			case 'property':
				mergeMap.props.set(newMember.propName, newMember);
				break;
		}
	}

	// Return merged results with only "high" priorities
	return [...mergeMap.props.values(), ...mergeMap.attrs.values()].map((member) => ({
		...member,
		priority: 'high',
	}));
}

/**
 * Removes a member from the merge map
 * @param member
 * @param mergeMap
 */
function clearMergeMapWithMember(member: ComponentMember, mergeMap: MergeMap) {
	switch (member.kind) {
		case 'attribute':
			mergeMap.attrs.delete(member.attrName);
			break;
		case 'property':
			mergeMap.props.delete(member.propName);
			if (member.attrName != null) {
				mergeMap.attrs.delete(member.attrName);
			}
			break;
	}
}

/**
 * Finds a mergeable member
 * @param similar
 * @param mergeMap
 */
function findMemberToMerge(
	similar: ComponentMember,
	mergeMap: MergeMap,
): ComponentMember | undefined {
	const attrName = similar.attrName; //?.toLowerCase(); // (similar.kind === "attribute" && similar.attrName.toLowerCase()) || undefined;
	const propName = similar.propName; /*?.toLowerCase()*/ //(similar.kind === "property" && similar.propName.toLowerCase()) || undefined;

	// Return a member that matches either propName (prioritized) or attrName
	if (propName != null) {
		const mergeable = mergeMap.props.get(propName) || mergeMap.attrs.get(propName);
		if (mergeable != null) {
			return mergeable;
		}
	}

	if (attrName != null) {
		const mergeableAttr = mergeMap.attrs.get(attrName);
		if (mergeableAttr != null) {
			return mergeableAttr;
		}

		// Try to find a prop with the attr name.
		// Don't return the prop if it already has an attribute that is not equals to the attr name
		const mergeableProp = mergeMap.props.get(attrName);
		if (mergeableProp != null && mergeableProp.attrName == null) {
			return mergeableProp;
		}

		for (const mergedAttr of mergeMap.props.values()) {
			if (mergedAttr.attrName === attrName) {
				return mergedAttr;
			}
		}
	}
	return;
}

/**
 * Merges two members of the same kind into each other.
 * This operation prioritizes leftMember
 * @param leftMember
 * @param rightMember
 * @param compiler
 */
function mergeMemberIntoMember<T extends ComponentMemberProperty | ComponentMemberAttribute>(
	leftMember: T,
	rightMember: T,
	compiler: AnalyzerVisitContext['compiler'],
): T {
	// Always prioritize merging attribute into property if possible
	if (leftMember.kind === 'attribute' && rightMember.kind === 'property') {
		return mergeMemberIntoMember(rightMember, leftMember, compiler);
	}
	// Property accessors have separate read and write types; property bindings use the setter.
	// The node can be missing for members parsed from plain block comments.
	const leftNode = resolveLocation(leftMember.node, compiler);
	const rightNode = resolveLocation(rightMember.node, compiler);
	const setterMember =
		leftMember.kind === 'property' && leftNode != null && compiler.is(leftNode, 'SetAccessor')
			? leftMember
			: rightMember.kind === 'property' &&
				  rightNode != null &&
				  compiler.is(rightNode, 'SetAccessor')
				? rightMember
				: undefined;
	const type =
		setterMember?.type ??
		(leftMember.kind === rightMember.kind || leftMember.kind === 'property'
			? (leftMember.type ?? rightMember.type)
			: rightMember.kind === 'property'
				? (rightMember.type ?? leftMember.type)
				: undefined);

	return {
		...leftMember,
		node: setterMember?.node ?? leftMember.node,
		attrName: leftMember.attrName ?? rightMember.attrName,
		type,
		typeHint: leftMember.typeHint ?? rightMember.typeHint,
		jsDoc: mergeJsDoc(leftMember.jsDoc, rightMember.jsDoc),
		modifiers: mergeModifiers(leftMember.modifiers, rightMember.modifiers),
		meta: leftMember.meta ?? rightMember.meta,
		default: leftMember.default === undefined ? rightMember.default : leftMember.default,
		required: leftMember.required ?? rightMember.required,
		visibility: leftMember.visibility ?? rightMember.visibility,
		deprecated: leftMember.deprecated ?? rightMember.deprecated,
		declaration: rightMember.declaration ?? leftMember.declaration,
	};
}
