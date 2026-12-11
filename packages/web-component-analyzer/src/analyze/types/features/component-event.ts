import type {
	CompilerLocation,
	CompilerType,
	CompilerOperation,
} from '../../compiler-interface.js';
import type { VisibilityKind } from '../visibility-kind.js';
import type { ComponentFeatureBase } from './component-feature.js';

export interface ComponentEvent extends ComponentFeatureBase {
	name: string;
	node: CompilerLocation;
	type?: (compiler: CompilerOperation) => CompilerType;
	typeHint?: string;
	visibility?: VisibilityKind;
	deprecated?: boolean | string;
}
