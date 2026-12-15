import type {
	HtmlAttr,
	HtmlCssPart,
	HtmlDataCollection,
	HtmlEvent,
	HtmlMember,
	HtmlProp,
	HtmlSlot,
	HtmlTag,
	NamedHtmlDataCollection,
	HtmlCssProperty,
} from '../../parse/parse-html-data/html-tag.js';

import {
	mergeCssParts,
	mergeHtmlAttrs,
	mergeHtmlEvents,
	mergeHtmlProps,
	mergeHtmlSlots,
	mergeHtmlTags,
	mergeCssProperties,
} from '../../parse/parse-html-data/html-tag.js';
import { forgetCollection, HtmlDataSource } from './html-data-source.js';

export enum HtmlDataSourceKind {
	DECLARED = 0,
	USER = 1,
	BUILT_IN = 2,
	BUILT_IN_DECLARED = 3,
}

export class HtmlDataSourceMerged {
	private subclassExtensions = new Map<string, HtmlTag>();

	private readonly layers = {
		[HtmlDataSourceKind.DECLARED]: new HtmlDataSource(),
		[HtmlDataSourceKind.USER]: new HtmlDataSource(),
		[HtmlDataSourceKind.BUILT_IN]: new HtmlDataSource(),
		[HtmlDataSourceKind.BUILT_IN_DECLARED]: new HtmlDataSource(),
	};

	private combinedHtmlDataSource = new HtmlDataSource();

	private relatedForTagName = {
		attrs: new Map<string, ReadonlyMap<string, HtmlAttr>>(),
		events: new Map<string, ReadonlyMap<string, HtmlEvent>>(),
		slots: new Map<string, ReadonlyMap<string, HtmlSlot>>(),
		props: new Map<string, ReadonlyMap<string, HtmlProp>>(),
		cssParts: new Map<string, ReadonlyMap<string, HtmlCssPart>>(),
		cssProperties: new Map<string, ReadonlyMap<string, HtmlCssProperty>>(),
	};

	get globalTags(): ReadonlyMap<string, HtmlTag> {
		return this.combinedHtmlDataSource.globalTags;
	}

	private clearCaches(): void {
		// Bubbling events and CSS completions can depend on any tag, including newly added ones.
		for (const cache of Object.values(this.relatedForTagName)) {
			cache.clear();
		}
	}

	private rebuild(): void {
		// In enum order, the last tag supplies conflicting members and the first global wins.
		const layers = Object.values(this.layers);
		const combined = new HtmlDataSource();
		combined.absorbCollection({
			tags: mergeHtmlTags(layers.flatMap((layer) => [...layer.globalTags.values()])),
			global: {
				attributes: mergeHtmlAttrs(layers.flatMap((layer) => [...layer.globalAttributes.values()])),
				events: mergeHtmlEvents(layers.flatMap((layer) => [...layer.globalEvents.values()])),
				properties: mergeHtmlProps(layers.flatMap((layer) => [...layer.globalProperties.values()])),
				slots: mergeHtmlSlots(layers.flatMap((layer) => [...layer.globalSlots.values()])),
				cssParts: mergeCssParts(layers.flatMap((layer) => [...layer.globalCssParts.values()])),
				cssProperties: mergeCssProperties(
					layers.flatMap((layer) => [...layer.globalCssProperties.values()]),
				),
			},
		});
		this.combinedHtmlDataSource = combined;
		this.clearCaches();
	}

	replaceCollections(
		collections: readonly HtmlDataCollection[],
		register: HtmlDataSourceKind,
	): void {
		this.layers[register] = new HtmlDataSource(collections);
		this.rebuild();
	}

	forgetCollection(collection: NamedHtmlDataCollection, register: HtmlDataSourceKind): void {
		forgetCollection(this.layers[register], collection);
		this.rebuild();
	}

	absorbCollection(collection: HtmlDataCollection, register: HtmlDataSourceKind): void {
		this.layers[register].absorbCollection(collection);
		this.rebuild();
	}

	getHtmlTag(tagName: string): HtmlTag | undefined {
		return this.globalTags.get(tagName.toLowerCase());
	}

	absorbSubclassExtension(name: string, extension: HtmlTag | undefined): void {
		if (extension) {
			this.subclassExtensions.set(name, extension);
		} else {
			this.subclassExtensions.delete(name);
		}
		this.clearCaches();
	}

	getSubclassExtensions(_tagName?: string): HtmlTag[] {
		// Right now, always return "HTMLElement" subclass extension
		const extension = this.subclassExtensions.get('HTMLElement');
		return extension != null ? [extension] : [];
	}

	getAllAttributesForTag(tagName: string): ReadonlyMap<string, HtmlAttr> {
		if (!this.relatedForTagName.attrs.has(tagName)) {
			this.relatedForTagName.attrs.set(
				tagName,
				mergeRelatedMembers(this.iterateAllAttributesForNode(tagName)),
			);
		}

		return this.relatedForTagName.attrs.get(tagName)!;
	}

	getAllPropertiesForTag(tagName: string): ReadonlyMap<string, HtmlProp> {
		if (!this.relatedForTagName.props.has(tagName)) {
			this.relatedForTagName.props.set(
				tagName,
				mergeRelatedMembers(this.iterateAllPropertiesForNode(tagName)),
			);
		}

		return this.relatedForTagName.props.get(tagName)!;
	}

	getAllEventsForTag(tagName: string): ReadonlyMap<string, HtmlEvent> {
		if (!this.relatedForTagName.events.has(tagName)) {
			this.relatedForTagName.events.set(
				tagName,
				mergeRelatedEvents(this.iterateAllEventsForNode(tagName)),
			);
		}

		return this.relatedForTagName.events.get(tagName)!;
	}

	getAllSlotForTag(tagName: string): ReadonlyMap<string, HtmlSlot> {
		if (!this.relatedForTagName.slots.has(tagName)) {
			this.relatedForTagName.slots.set(
				tagName,
				mergeRelatedSlots(this.iterateAllSlotsForNode(tagName)),
			);
		}

		return this.relatedForTagName.slots.get(tagName)!;
	}

	getAllCssPartsForTag(tagName: string): ReadonlyMap<string, HtmlCssPart> {
		if (!this.relatedForTagName.cssParts.has(tagName)) {
			this.relatedForTagName.cssParts.set(
				tagName,
				mergeRelatedCssParts(this.iterateAllCssPartsForNode(tagName)),
			);
		}

		return this.relatedForTagName.cssParts.get(tagName)!;
	}

	getAllCssPropertiesForTag(tagName: string): ReadonlyMap<string, HtmlCssProperty> {
		if (!this.relatedForTagName.cssProperties.has(tagName)) {
			this.relatedForTagName.cssProperties.set(
				tagName,
				mergeRelatedCssProperties(this.iterateAllCssPropertiesForNode(tagName)),
			);
		}

		return this.relatedForTagName.cssProperties.get(tagName)!;
	}

	private iterateGlobalAttributes(): Iterable<HtmlAttr> {
		return this.combinedHtmlDataSource.globalAttributes.values();
	}

	private iterateGlobalEvents(): Iterable<HtmlEvent> {
		return this.combinedHtmlDataSource.globalEvents.values();
	}

	private iterateGlobalProperties(): Iterable<HtmlProp> {
		return this.combinedHtmlDataSource.globalProperties.values();
	}

	private iterateGlobalSlots(): Iterable<HtmlSlot> {
		return this.combinedHtmlDataSource.globalSlots.values();
	}

	private iterateGlobalCssParts(): Iterable<HtmlCssPart> {
		return this.combinedHtmlDataSource.globalCssParts.values();
	}

	private iterateGlobalCssProperties(): Iterable<HtmlCssPart> {
		return this.combinedHtmlDataSource.globalCssProperties.values();
	}

	private *iterateAllPropertiesForNode(tagName: string): Iterable<HtmlProp> {
		// Html tag properties
		const htmlTag = this.getHtmlTag(tagName);
		if (htmlTag != null) {
			yield* htmlTag.properties;
		}

		// Extension properties
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.properties;
		}

		// Global propertjes
		yield* this.iterateGlobalProperties();
	}

	private *iterateAllEventsForNode(tagName: string): Iterable<HtmlEvent> {
		// Html tag events
		const htmlTag = this.getHtmlTag(tagName);
		if (htmlTag != null) {
			yield* htmlTag.events;
		}

		// Extension events
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.events;
		}

		// All events on other tags (because they bubble)
		if (htmlTag == null || htmlTag.events.length === 0) {
			for (const tag of this.globalTags.values()) {
				if (tag.tagName !== tagName) {
					yield* tag.events;
				}
			}

			// Global events
			yield* this.iterateGlobalEvents();
		} else {
			// If we emitted some events from the main html tag, don't emit these events again
			const eventNameSet = new Set(htmlTag.events.map((e) => e.name));

			for (const tag of this.globalTags.values()) {
				if (tag.tagName !== tagName) {
					for (const evt of tag.events) {
						if (!eventNameSet.has(evt.name)) {
							yield evt;
						}
					}
				}
			}

			// Global events
			for (const evt of this.iterateGlobalEvents()) {
				if (!eventNameSet.has(evt.name)) {
					yield evt;
				}
			}
		}
	}

	private *iterateAllAttributesForNode(tagName: string): Iterable<HtmlAttr> {
		// Html tag attributes
		const htmlTag = this.getHtmlTag(tagName);
		if (htmlTag != null) {
			yield* htmlTag.attributes;
		}

		// Extension attributes
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.attributes;
		}

		// Global attributes
		yield* this.iterateGlobalAttributes();
	}

	private *iterateAllSlotsForNode(tagName: string): Iterable<HtmlSlot> {
		// Html tag attributes
		const htmlTag = this.getHtmlTag(tagName);
		if (htmlTag != null) {
			yield* htmlTag.slots;
		}

		// Extension attributes
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.slots;
		}

		// Global slots
		yield* this.iterateGlobalSlots();
	}

	private *iterateAllCssPartsForNode(tagName: string): Iterable<HtmlCssPart> {
		if (tagName === '') {
			// Iterate all css parts for all tags if no tag name has been given
			for (const tag of this.combinedHtmlDataSource.globalTags.values()) {
				yield* tag.cssParts;
			}
		} else {
			const htmlTag = this.getHtmlTag(tagName);
			if (htmlTag != null) {
				yield* htmlTag.cssParts;
			}
		}

		// Extension attributes
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.cssParts;
		}

		// Global slots
		yield* this.iterateGlobalCssParts();
	}

	private *iterateAllCssPropertiesForNode(tagName: string): Iterable<HtmlCssProperty> {
		if (tagName === '') {
			// Iterate all css custom properties for all tags
			for (const tag of this.combinedHtmlDataSource.globalTags.values()) {
				yield* tag.cssProperties;
			}
		} else {
			const htmlTag = this.getHtmlTag(tagName);
			if (htmlTag != null) {
				yield* htmlTag.cssProperties;
			}
		}

		// Extension attributes
		const extensions = this.getSubclassExtensions(tagName);
		for (const extTag of extensions) {
			yield* extTag.cssProperties;
		}

		// Global slots
		yield* this.iterateGlobalCssProperties();
	}
}

function mergeRelatedMembers<T extends HtmlMember>(members: Iterable<T>): ReadonlyMap<string, T> {
	const mergedMembers = new Map<string, T>();
	for (const member of members) {
		// For now, lowercase all names because "parse5" doesn't distinguish between uppercase and lowercase
		const name = member.name.toLowerCase();

		const existingMember = mergedMembers.get(name);
		if (existingMember == null) {
			mergedMembers.set(name, member);
		} else {
			mergedMembers.set(name, {
				...existingMember,
				description: undefined,
				required: existingMember.required && member.required,
				builtIn: existingMember.required && member.required,
				fromTagName: existingMember.fromTagName || member.fromTagName,
				related:
					existingMember.related == null
						? [existingMember, member]
						: [...existingMember.related, member],
			});
		}
	}
	return mergedMembers;
}

function mergeNamedRelated<T extends { name: string; related?: T[] }>(
	items: Iterable<T>,
): ReadonlyMap<string, T> {
	const merged = new Map<string, T>();

	for (const item of items) {
		// For now, lowercase all names because "parse5" doesn't distinguish between uppercase and lowercase
		const name = item.name.toLowerCase();

		const existingItem = merged.get(name);

		if (existingItem != null) {
			merged.set(name, {
				...item,
				related: existingItem.related == null ? [existingItem, item] : [existingItem.related, item],
			});
		} else {
			merged.set(name, item);
		}
	}

	return merged;
}

function mergeRelatedSlots(slots: Iterable<HtmlSlot>): ReadonlyMap<string, HtmlSlot> {
	return mergeNamedRelated(slots);
}

function mergeRelatedCssParts(cssParts: Iterable<HtmlCssPart>): ReadonlyMap<string, HtmlCssPart> {
	return mergeNamedRelated(cssParts);
}

function mergeRelatedCssProperties(
	cssProperties: Iterable<HtmlCssPart>,
): ReadonlyMap<string, HtmlCssProperty> {
	return mergeNamedRelated(cssProperties);
}

function mergeRelatedEvents(events: Iterable<HtmlEvent>): ReadonlyMap<string, HtmlEvent> {
	const mergedAttrs = new Map<string, HtmlEvent>();
	for (const event of events) {
		// For now, lowercase all names because "parse5" doesn't distinguish between uppercase and lowercase
		const name = event.name.toLowerCase();

		const existingEvent = mergedAttrs.get(name);
		if (existingEvent == null) {
			mergedAttrs.set(name, event);
		} else {
			mergedAttrs.set(name, {
				...existingEvent,
				global: existingEvent.global && event.global,
				description: undefined,
				related:
					existingEvent.related == null
						? [existingEvent, event]
						: [...existingEvent.related, event],
				fromTagName: existingEvent.fromTagName || event.fromTagName,
			});
		}
	}
	return mergedAttrs;
}
