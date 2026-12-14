import type { CompilerLocation } from '../compiler-interface.js';
import type { ComponentDeclaration } from './component-declaration.js';

export interface ComponentDefinition {
	sourceFile: CompilerLocation;

	identifierNodes: Set<CompilerLocation>;
	tagNameNodes: Set<CompilerLocation>;

	tagName: string;
	/** This file registers the element via customElements.define or @customElement. */
	hasRegistration?: boolean;
	/** Constructor identifier at each registration site. Missing for factories and class expressions. */
	registrationNodes?: (CompilerLocation | undefined)[];
	declaration?: ComponentDeclaration;
}
