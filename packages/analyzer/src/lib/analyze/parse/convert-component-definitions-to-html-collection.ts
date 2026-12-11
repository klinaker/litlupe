import type {
	AnalyzerResult,
	ComponentDeclaration,
	ComponentDefinition,
	ComponentFeatures,
} from '@litlupe/web-component-analyzer';

import type { LitCompilerOperation } from '../compiler-interface.js';
import type { HtmlDataCollection, HtmlDataFeatures, HtmlTag } from './parse-html-data/html-tag.js';

export interface AnalyzeResultConversionOptions {
	addDeclarationPropertiesAsAttributes?: boolean;
	operation: LitCompilerOperation;
}

export function convertAnalyzeResultToHtmlCollection(
	result: AnalyzerResult,
	options: AnalyzeResultConversionOptions,
): HtmlDataCollection {
	const tags = result.componentDefinitions.map((definition) =>
		convertComponentDeclarationToHtmlTag(definition.declaration, definition, options),
	);

	const global =
		result.globalFeatures == null
			? {}
			: convertComponentFeaturesToHtml(result.globalFeatures, options);

	return {
		tags,
		global,
	};
}

export function convertComponentDeclarationToHtmlTag(
	declaration: ComponentDeclaration | undefined,
	definition: ComponentDefinition | undefined,
	{ operation, addDeclarationPropertiesAsAttributes }: AnalyzeResultConversionOptions,
): HtmlTag {
	const tagName = definition?.tagName ?? '';

	const builtIn =
		definition == null ||
		(declaration?.sourceFile || definition.sourceFile).fileName.endsWith('lib.dom.d.ts');

	if (declaration == null) {
		return {
			tagName,
			builtIn,
			attributes: [],
			events: [],
			properties: [],
			slots: [],
			cssParts: [],
			cssProperties: [],
		};
	}

	const htmlTag: HtmlTag = {
		declaration,
		tagName,
		builtIn,
		description: declaration.jsDoc?.description,
		...convertComponentFeaturesToHtml(declaration, { operation, builtIn, fromTagName: tagName }),
	};

	if (addDeclarationPropertiesAsAttributes && !builtIn) {
		for (const htmlProp of htmlTag.properties) {
			// The node is missing for members parsed from plain block comments.
			if (
				htmlProp.declaration != null &&
				htmlProp.declaration.attrName == null &&
				htmlProp.declaration.node != null &&
				operation.fileInfo(operation.sourceFile(htmlProp.declaration.node.fileName)!)
					.isDeclarationFile
			) {
				htmlTag.attributes.push({
					...htmlProp,
					kind: 'attribute',
				});
			}
		}
	}

	return htmlTag;
}

function convertComponentFeaturesToHtml(
	features: ComponentFeatures,
	{
		builtIn,
		fromTagName,
	}: AnalyzeResultConversionOptions & { builtIn?: boolean; fromTagName?: string },
): HtmlDataFeatures {
	const result: HtmlDataFeatures = {
		attributes: [],
		events: [],
		properties: [],
		slots: [],
		cssParts: [],
		cssProperties: [],
	};

	for (const event of features.events) {
		result.events.push({
			declaration: event,
			description: event.jsDoc?.description,
			name: event.name,
			type: event.type,
			fromTagName,
			builtIn,
		});

		result.attributes.push({
			kind: 'attribute',
			name: `on${event.name}`,
			description: event.jsDoc?.description,
			typeSpec: { kind: 'string' },
			declaration: {
				attrName: `on${event.name}`,
				jsDoc: event.jsDoc,
				kind: 'attribute',
				node: event.node,
				type: (compiler) => compiler.typeFromSpec({ kind: 'any' }),
			},
			builtIn,
			fromTagName,
		});
	}

	for (const cssPart of features.cssParts) {
		result.cssParts.push({
			declaration: cssPart,
			description: cssPart.jsDoc?.description,
			name: cssPart.name || '',
			fromTagName,
		});
	}

	for (const cssProp of features.cssProperties) {
		result.cssProperties.push({
			declaration: cssProp,
			description: cssProp.jsDoc?.description,
			name: cssProp.name || '',
			typeHint: cssProp.typeHint,
			fromTagName,
		});
	}

	for (const slot of features.slots) {
		result.slots.push({
			declaration: slot,
			description: slot.jsDoc?.description,
			name: slot.name || '',
			fromTagName,
		});
	}

	for (const member of features.members) {
		// Only add public members
		if (member.visibility != null && member.visibility !== 'public') {
			continue;
		}

		// Only add non-static members
		if (member.modifiers?.has('static')) {
			continue;
		}

		// Only add writable members
		if (member.modifiers?.has('readonly')) {
			continue;
		}

		const base = {
			declaration: member,
			description: member.jsDoc?.description,
			type: member.type,
			builtIn,
			fromTagName,
		};

		if (member.kind === 'property') {
			result.properties.push({
				...base,
				kind: 'property',
				name: member.propName,
				required: member.required,
			});
		}

		if ('attrName' in member && member.attrName != null) {
			result.attributes.push({
				...base,
				kind: 'attribute',
				name: member.attrName,
				required: member.required,
			});
		}
	}

	return result;
}
