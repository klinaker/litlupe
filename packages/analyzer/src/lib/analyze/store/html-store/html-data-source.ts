import type {
	HtmlAttr,
	HtmlCssPart,
	HtmlCssProperty,
	HtmlDataCollection,
	HtmlEvent,
	HtmlProp,
	HtmlSlot,
	HtmlTag,
	NamedHtmlDataCollection,
} from '../../parse/parse-html-data/html-tag.js';

import { mergeHtmlTags } from '../../parse/parse-html-data/html-tag.js';

function add<T extends { name: string }>(index: Map<string, T>, values: readonly T[] = []) {
	for (const value of values) {
		index.set(value.name.toLowerCase(), value);
	}
}

function remove(index: Map<string, unknown>, names: readonly string[] = []) {
	for (const name of names) {
		index.delete(name.toLowerCase());
	}
}

/** One layer. Keys follow parse5's case-insensitive lookup. */
export class HtmlDataSource {
	readonly globalTags = new Map<string, HtmlTag>();
	readonly globalAttributes = new Map<string, HtmlAttr>();
	readonly globalEvents = new Map<string, HtmlEvent>();
	readonly globalProperties = new Map<string, HtmlProp>();
	readonly globalSlots = new Map<string, HtmlSlot>();
	readonly globalCssParts = new Map<string, HtmlCssPart>();
	readonly globalCssProperties = new Map<string, HtmlCssProperty>();

	constructor(collections: readonly HtmlDataCollection[] = []) {
		for (const { global } of collections) {
			this.absorbGlobals(global);
		}
		this.absorbTags(mergeHtmlTags(collections.flatMap(({ tags }) => tags)));
	}

	private absorbTags(tags: HtmlTag[]): void {
		for (const tag of tags) {
			this.globalTags.set(tag.tagName.toLowerCase(), tag);
		}
	}

	private absorbGlobals(global: HtmlDataCollection['global']): void {
		add(this.globalAttributes, global.attributes);
		add(this.globalEvents, global.events);
		add(this.globalProperties, global.properties);
		add(this.globalSlots, global.slots);
		add(this.globalCssParts, global.cssParts);
		add(this.globalCssProperties, global.cssProperties);
	}

	absorbCollection({ tags, global }: HtmlDataCollection): void {
		this.absorbTags(tags);
		this.absorbGlobals(global);
	}
}

export function forgetCollection(
	layer: HtmlDataSource,
	{ tags, global }: NamedHtmlDataCollection,
): void {
	remove(layer.globalTags, tags);
	remove(layer.globalAttributes, global.attributes);
	remove(layer.globalEvents, global.events);
	remove(layer.globalProperties, global.properties);
	remove(layer.globalSlots, global.slots);
	remove(layer.globalCssParts, global.cssParts);
	remove(layer.globalCssProperties, global.cssProperties);
}
