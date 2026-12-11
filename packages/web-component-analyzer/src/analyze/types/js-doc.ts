import type { CompilerLocation } from '../compiler-interface.js';

export interface JsDocTagParsed {
	tag: string;
	name?: string;
	type?: string;
	optional?: boolean;
	default?: unknown;
	description?: string;
	className?: string;
	namespace?: string;
}

export interface JsDocTag {
	node?: CompilerLocation;
	comment?: string;
	tag: string;
	parsed: () => JsDocTagParsed;
}

export interface JsDoc {
	node?: CompilerLocation;
	description?: string;
	tags?: JsDocTag[];
}
