import type { AnalyzerVisitContext } from '../analyzer-visit-context.js';
import type { CompilerNode } from '../compiler-interface.js';
import type {
	ComponentDeclaration,
	ComponentDeclarationKind,
	ComponentHeritageClause,
} from '../types/component-declaration.js';
import type { ComponentCssPart } from '../types/features/component-css-part.js';
import type { ComponentCssProperty } from '../types/features/component-css-property.js';
import type { ComponentEvent } from '../types/features/component-event.js';
import type { ComponentFeature } from '../types/features/component-feature.js';
import type { ComponentMember } from '../types/features/component-member.js';
import type { ComponentMethod } from '../types/features/component-method.js';
import type { ComponentSlot } from '../types/features/component-slot.js';

export type PriorityKind = 'low' | 'medium' | 'high';

export interface DefinitionNodeResult {
	tagName: string;
	isRegistration?: boolean;

	tagNameNode?: CompilerNode; // Where to find the node that contains the name of the component
	identifierNode?: CompilerNode; // Where to find the node that refers to the declaration node
	declarationNode?: CompilerNode; // Where to find the node that contains the implementation of the component

	analyzerFlavor?: AnalyzerFlavor;
}

export interface FeatureVisitReturnTypeMap {
	member: ComponentMember;
	method: ComponentMethod;
	cssproperty: ComponentCssProperty;
	csspart: ComponentCssPart;
	event: ComponentEvent;
	slot: ComponentSlot;
}

export interface ComponentFeatureCollection {
	members: ComponentMember[];
	methods: ComponentMethod[];
	events: ComponentEvent[];
	slots: ComponentSlot[];
	cssProperties: ComponentCssProperty[];
	cssParts: ComponentCssPart[];
}

export interface AnalyzerDeclarationVisitContext extends AnalyzerVisitContext {
	//getDefinition: () => ComponentDefinition;
	getDeclaration: () => ComponentDeclaration;
	declarationNode: CompilerNode;
	sourceFile: CompilerNode;
}

export type FeatureDiscoverVisitMap<Context extends AnalyzerVisitContext> = {
	[K in ComponentFeature]: (
		node: CompilerNode,
		context: Context,
	) => FeatureVisitReturnTypeMap[K][] | undefined;
};

export type FeatureRefineVisitMap = {
	[K in ComponentFeature]: (
		feature: FeatureVisitReturnTypeMap[K],
		context: AnalyzerVisitContext,
	) => FeatureVisitReturnTypeMap[K] | FeatureVisitReturnTypeMap[K][] | undefined;
};

export interface InheritanceResult {
	heritageClauses?: (Omit<ComponentHeritageClause, 'identifier'> & { identifier: CompilerNode })[];
	declarationNodes?: CompilerNode[];
	declarationKind?: ComponentDeclarationKind;
}

export interface AnalyzerFlavor {
	excludeNode?(node: CompilerNode, context: AnalyzerVisitContext): boolean | undefined;
	discoverDefinitions?(
		node: CompilerNode,
		context: AnalyzerVisitContext,
	): DefinitionNodeResult[] | undefined;
	/** All syntax kinds accepted by discoverDefinitions; omitted for unrestricted custom flavors. */
	definitionKinds?: readonly string[];
	discoverInheritance?(
		node: CompilerNode,
		context: AnalyzerVisitContext,
	): InheritanceResult | undefined;
	discoverFeatures?: Partial<FeatureDiscoverVisitMap<AnalyzerDeclarationVisitContext>>;
	discoverGlobalFeatures?: Partial<FeatureDiscoverVisitMap<AnalyzerVisitContext>>;
	refineFeature?: Partial<FeatureRefineVisitMap>;
	refineDeclaration?(
		declaration: ComponentDeclaration,
		context: AnalyzerDeclarationVisitContext,
	): ComponentDeclaration | undefined;
}
