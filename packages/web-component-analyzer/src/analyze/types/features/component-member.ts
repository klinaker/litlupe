import type {
	CompilerLocation,
	CompilerType,
	CompilerOperation,
} from '../../compiler-interface.js';
import type { PriorityKind } from '../../flavors/analyzer-flavor.js';
import type { ModifierKind } from '../modifier-kind.js';
import type { VisibilityKind } from '../visibility-kind.js';
import type { ComponentFeatureBase } from './component-feature.js';
import type { LitElementPropertyConfig } from './lit-element-property-config.js';

export type ComponentMemberKind = 'property' | 'attribute';

export type ComponentMemberReflectKind = 'to-attribute' | 'to-property' | 'both';

export interface ComponentMemberBase extends ComponentFeatureBase {
	kind: ComponentMemberKind;
	node: CompilerLocation;
	priority?: PriorityKind;

	typeHint?: string;
	type: undefined | ((compiler: CompilerOperation) => CompilerType);

	meta?: LitElementPropertyConfig;

	visibility?: VisibilityKind;
	reflect?: ComponentMemberReflectKind;
	required?: boolean;
	deprecated?: boolean | string;
	default?: unknown;
	modifiers?: Set<ModifierKind>;
}

export interface ComponentMemberProperty extends ComponentMemberBase {
	kind: 'property';
	propName: string;
	attrName?: string;
}

export interface ComponentMemberAttribute extends ComponentMemberBase {
	kind: 'attribute';
	attrName: string;
	propName?: undefined;
	modifiers?: undefined;
}

export type ComponentMember = ComponentMemberProperty | ComponentMemberAttribute;
