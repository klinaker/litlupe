import type { CompilerLocation } from '../compiler-interface.js';
import type { ComponentCssPart } from './features/component-css-part.js';
import type { ComponentCssProperty } from './features/component-css-property.js';
import type { ComponentEvent } from './features/component-event.js';
import type { ComponentMember } from './features/component-member.js';
import type { ComponentMethod } from './features/component-method.js';
import type { ComponentSlot } from './features/component-slot.js';
import type { JsDoc } from './js-doc.js';

export interface ComponentFeatures {
	members: ComponentMember[];
	methods: ComponentMethod[];
	events: ComponentEvent[];
	slots: ComponentSlot[];
	cssProperties: ComponentCssProperty[];
	cssParts: ComponentCssPart[];
}

export type ComponentHeritageClauseKind = 'implements' | 'extends' | 'mixin';

export interface ComponentHeritageClause {
	kind: ComponentHeritageClauseKind;
	identifier: CompilerLocation;
	declaration: ComponentDeclaration | undefined;
}

export type ComponentDeclarationKind = 'mixin' | 'interface' | 'class';

export interface ComponentDeclaration extends ComponentFeatures {
	sourceFile: CompilerLocation;
	node: CompilerLocation;
	declarationNodes: Set<CompilerLocation>;

	kind: ComponentDeclarationKind;
	jsDoc?: JsDoc;
	symbol?: string;
	deprecated?: boolean | string;
	heritageClauses: ComponentHeritageClause[];
}
