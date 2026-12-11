import type {
	CompilerLocation,
	CompilerType,
	CompilerOperation,
} from '../../compiler-interface.js';
import type { VisibilityKind } from '../visibility-kind.js';
import type { ComponentFeatureBase } from './component-feature.js';

export interface ComponentMethod extends ComponentFeatureBase {
	name: string;
	node?: CompilerLocation;
	type?: (compiler: CompilerOperation) => CompilerType;

	visibility?: VisibilityKind;
	//modifiers?: Set<ModifierKind>;
}
