import type { CompilerNode, CompilerOperation, CompilerTypeSpec } from '../compiler-interface.js';
import type { JsDoc, JsDocTag, JsDocTagParsed } from '../types/js-doc.js';

import { arrayDefined } from './array-util.js';
import { getLeadingCommentForNode } from './ast-util.js';
import { lazy } from './lazy.js';

// Keep delayed parsing outside compiler traversal scopes: their lexical parents
// can otherwise retain the closed operation and its Program through cached docs.
function lazyParseJsDocTag(comment: string): () => JsDocTagParsed {
	return lazy(() => parseJsDocTagString(comment));
}

/**
 * Returns typescript jsdoc node for a given node
 * @param node
 * @param compiler
 */
function getJSDocNode(node: CompilerNode, compiler: CompilerOperation): CompilerNode | undefined {
	const tag = compiler.jsDocTags(node)[0];
	const parent = tag == null ? undefined : compiler.parent(tag);
	if (parent != null && compiler.is(parent, 'JSDoc')) {
		return parent;
	}

	return compiler.nodes(node, 'jsDoc').find((node) => compiler.is(node, 'JSDoc'));
}

/**
 * Returns jsdoc for a given node.
 * @param node
 * @param compiler
 * @param tagNames
 */
export function getJsDoc(
	node: CompilerNode,
	compiler: CompilerOperation,
	tagNames?: string[],
): JsDoc | undefined {
	const jsDocNode = getJSDocNode(node, compiler);

	// If we couldn't find jsdoc, find and parse the jsdoc string ourselves
	if (jsDocNode == null) {
		const leadingComment = getLeadingCommentForNode(node, compiler);

		if (leadingComment != null) {
			const jsDoc = parseJsDocString(leadingComment);

			// Return this jsdoc if we don't have to filter by tag name
			if (jsDoc == null || tagNames == null || tagNames.length === 0) {
				return jsDoc;
			}

			return {
				...jsDoc,
				tags: jsDoc.tags?.filter((t) => tagNames.includes(t.tag)),
			};
		}

		return undefined;
	}

	// Parse all jsdoc tags
	// Typescript removes some information after parsing jsdoc tags, so unfortunately we will have to parse.
	return {
		description:
			compiler.value(jsDocNode, 'comment') == null
				? undefined
				: unescapeJSDoc(String(compiler.value(jsDocNode, 'comment'))),
		node: compiler.location(jsDocNode),
		tags:
			compiler.nodes(jsDocNode, 'tags') == null
				? []
				: arrayDefined(
						compiler.nodes(jsDocNode, 'tags').map((node) => {
							const tag = String(
								String(compiler.value(compiler.node(node, 'tagName')!, 'escapedText')),
							);

							// Filter by tag name
							if (
								tagNames != null &&
								tagNames.length > 0 &&
								!tagNames.includes(tag.toLowerCase())
							) {
								return undefined;
							}

							// If Typescript generated a "type expression" or "name", comment will not include those.
							// We can't just use what typescript parsed because it doesn't include things like optional jsdoc: name notation [...]
							// Therefore we need to manually get the text and remove newlines/*
							const typeExpressionPart =
								compiler.node(node, 'typeExpression') == null
									? undefined
									: compiler.text(compiler.node(node, 'typeExpression')!);
							const namePart =
								compiler.node(node, 'name') == null
									? undefined
									: compiler.text(compiler.node(node, 'name')!);

							const fullComment = typeExpressionPart?.startsWith('@')
								? // To make matters worse, if Typescript can't parse a certain jsdoc, it will include the rest of the jsdocs tag from there in "typeExpressionPart"
									// Therefore we check if there are multiple jsdoc tags in the string to only take the first one
									// This will discard the following jsdocs, but at least we don't crash :-)
									typeExpressionPart.split(/\n\s*\*\s?@/)[0] || ''
								: `@${tag}${typeExpressionPart != null ? ` ${typeExpressionPart} ` : ''}${namePart != null ? ` ${namePart} ` : ''} ${
										compiler.value(node, 'comment') || ''
									}`;

							const comment =
								typeof compiler.value(node, 'comment') === 'string'
									? String(compiler.value(node, 'comment'))
											.replace(/^\s*-\s*/, '')
											.trim()
									: '';

							return {
								node: compiler.location(node),
								tag,
								comment,
								parsed: lazyParseJsDocTag(fullComment),
							};
						}),
					),
	};
}

/**
 * Converts a given string to a SimpleType
 * Defaults to ANY
 * See http://usejsdoc.org/tags-type.html
 * @param str
 * @param context
 */
/** Parsed JSDoc data is safe to retain between Snapshots. */
export function parseJsDocTypeSpec(str: string): CompilerTypeSpec {
	if (str == null) {
		return { kind: 'any' };
	}
	switch (str.toLowerCase()) {
		case 'undefined':
		case 'null':
		case 'string':
		case 'number':
		case 'boolean':
			return { kind: str.toLowerCase() as 'undefined' | 'null' | 'string' | 'number' | 'boolean' };
		case 'array':
			return { kind: 'array', element: { kind: 'any' } };
		case 'object':
			return { kind: 'object' };
		case 'any':
		case '*':
			return { kind: 'any' };
	}
	if (str !== str.trim()) {
		return parseJsDocTypeSpec(str.trim());
	}
	if (str.includes('|')) {
		return {
			kind: 'union',
			types: str.split('|').map((value) => {
				const type = parseJsDocTypeSpec(value);
				return type.kind === 'named' && type.typeArguments == null
					? { ...type, fallback: 'literal' }
					: type;
			}),
		};
	}
	const prefix = str.match(/^(\?|!|(\.\.\.))(.+)$/);
	if (prefix != null) {
		const type = parseJsDocTypeSpec(prefix[3]);
		return prefix[1] === '?'
			? { kind: 'union', types: [{ kind: 'null' }, type] }
			: prefix[1] === '...'
				? { kind: 'array', element: type }
				: type;
	}
	const parens = str.match(/^\((.+)\)$/);
	if (parens != null) {
		return parseJsDocTypeSpec(parens[1]);
	}
	const literal = str.match(/^["'](.+)["']$/);
	if (literal != null) {
		return { kind: 'literal', value: literal[1] };
	}
	const array = str.match(/^\[(.+)]$/);
	if (array != null) {
		return { kind: 'array', element: parseJsDocTypeSpec(array[1]) };
	}
	const generic = str.match(/^(.*)<(.*)>$/);
	if (generic != null) {
		const args: string[] = [];
		for (const part of generic[2].split(/\s*,\s*/)) {
			if (part.match(/[}:]/) != null && args.length > 0) {
				args[args.length - 1] += `, ${part}`;
			} else {
				args.push(part);
			}
		}
		return { kind: 'named', name: generic[1], typeArguments: args.map(parseJsDocTypeSpec) };
	}
	return { kind: 'named', name: str };
}

export function getJsDocType(jsDoc: JsDoc): CompilerTypeSpec | undefined {
	const type = jsDoc.tags?.find((tag) => tag.tag === 'type')?.parsed().type;
	return type == null ? undefined : parseJsDocTypeSpec(type);
}

const JSDOC_TAGS_WITH_REQUIRED_NAME: string[] = ['param', 'fires', '@element', '@customElement'];

/**
 * Takes a string that represents a value in jsdoc and transforms it to a javascript value
 * @param value
 */
function parseJsDocValue(value: string | undefined): unknown {
	if (value == null) {
		return value;
	}

	// Parse quoted strings
	const quotedMatch = value.match(/^["'`](.*)["'`]$/);
	if (quotedMatch != null) {
		return quotedMatch[1];
	}

	// Parse keywords
	switch (value) {
		case 'false':
			return false;
		case 'true':
			return true;
		case 'undefined':
			return undefined;
		case 'null':
			return null;
	}

	// Parse number
	if (!isNaN(Number(value))) {
		return Number(value);
	}

	return value;
}

/**
 * Parses "@tag {type} name description" or "@tag name {type} description"
 * @param str
 */
function parseJsDocTagString(str: string): JsDocTagParsed {
	const jsDocTag: JsDocTagParsed = {
		tag: '',
	};

	if (str[0] !== '@') {
		return jsDocTag;
	}

	const moveStr = (byLength: string | number) => {
		str = str.substring(typeof byLength === 'number' ? byLength : byLength.length);
	};

	const unqouteStr = (quotedStr: string) => {
		return quotedStr.replace(/^['"](.+)["']$/, (_, match) => match);
	};

	const matchTag = () => {
		// Match tag
		// Example: "  @mytag"
		const tagResult = str.match(/^(\s*@(\S+))/);
		if (tagResult == null) {
			return jsDocTag;
		} else {
			// Move string to the end of the match
			// Example: "  @mytag|"
			moveStr(tagResult[1]);
			jsDocTag.tag = tagResult[2];
			return jsDocTag;
		}
	};

	const matchType = () => {
		// Match type
		// Example: "   {MyType}"
		const typeResult = str.match(/^(\s*{([\s\S]*)})/);
		if (typeResult != null) {
			// Move string to the end of the match
			// Example: "  {MyType}|"
			moveStr(typeResult[1]);
			jsDocTag.type = typeResult[2];
		}
	};

	const matchName = () => {
		// Match optional name
		// Example: "  [myname=mydefault]"
		const defaultNameResult = str.match(/^(\s*\[([\s\S]+)\])/);
		if (defaultNameResult != null) {
			// Move string to the end of the match
			// Example: "  [myname=mydefault]|"
			moveStr(defaultNameResult[1]);

			// Using [...] means that this doc is optional
			jsDocTag.optional = true;

			// Split the inner content between [...] into parts
			// Example:  "myname=mydefault" => "myname", "mydefault"
			const parts = defaultNameResult[2].split('=');
			if (parts.length === 2) {
				// Both name and default were given
				jsDocTag.name = unqouteStr(parts[0]);
				jsDocTag.default = parseJsDocValue(parts[1]);
			} else if (parts.length !== 0) {
				// No default was given
				jsDocTag.name = unqouteStr(parts[0]);
			}
		} else {
			// else, match required name
			// Example: "   myname"

			// A name is needed some jsdoc tags making it possible to include omit "-"
			// Therefore we don't look for "-" or line end if the name is required - in that case we only need to eat the first word to find the name.
			const regex = JSDOC_TAGS_WITH_REQUIRED_NAME.includes(jsDocTag.tag)
				? /^(\s*(\S+))/
				: /^(\s*(\S+))((\s*-[\s\S]+)|\s*)($|[\r\n])/;
			const nameResult = str.match(regex);
			if (nameResult != null) {
				// Move string to end of match
				// Example: "   myname|"
				moveStr(nameResult[1]);
				jsDocTag.name = unqouteStr(nameResult[2].trim());
			}
		}
	};

	const matchComment = () => {
		// Match comment
		if (str.length > 0) {
			// The rest of the string is parsed as comment. Remove "-" if needed.
			jsDocTag.description = str.replace(/^\s*-\s*/, '').trim() || undefined;
		}

		// Expand the name based on namespace and classname
		if (jsDocTag.name != null) {
			/**
			 * The name could look like this, so we need to parse and the remove the class name and namespace from the name
			 *   InputSwitch#[CustomEvent]input-switch-check-changed
			 *   InputSwitch#input-switch-check-changed
			 */
			const match = jsDocTag.name.match(/(.*)#(\[.*\])?(.*)/);
			if (match != null) {
				jsDocTag.className = match[1];
				jsDocTag.namespace = match[2];
				jsDocTag.name = match[3];
			}
		}
	};

	matchTag();
	matchType();
	matchName();

	// Type can come both before and after "name"
	if (jsDocTag.type == null) {
		matchType();
	}

	matchComment();

	return jsDocTag;
}

/**
 * Parses an entire jsdoc string
 * @param doc
 */
function parseJsDocString(doc: string): JsDoc | undefined {
	// Prepare lines
	const lines = doc.split('\n').map((line) => line.trim());
	let description = '';
	let readDescription = true;
	let currentTag = '';
	const tags: JsDocTag[] = [];

	/**
	 * Parsing will add to "currentTag" and commit it when necessary
	 */
	const commitCurrentTag = () => {
		if (currentTag.length > 0) {
			const tagToCommit = currentTag;

			const tagMatch = tagToCommit.match(/^@(\S+)\s*/);

			if (tagMatch != null) {
				tags.push({
					parsed: lazyParseJsDocTag(tagToCommit),
					node: undefined,
					tag: tagMatch[1],
					comment: tagToCommit.substr(tagMatch[0].length),
				});
			}
			currentTag = '';
		}
	};

	// Parse all lines one by one
	for (const line of lines) {
		// Don't parse the last line ("*/")
		if (line.match(/\*\//)) {
			continue;
		}

		// Match a line like: "* @mytag description"
		const tagCommentMatch = line.match(/(^\s*\*\s*)@\s*/);
		if (tagCommentMatch != null) {
			// Commit current tag (if any has been read). Now "currentTag" will reset.
			commitCurrentTag();
			// Add everything on the line from "@"
			currentTag += line.substr(tagCommentMatch[1].length);
			// We hit a jsdoc tag, so don't read description anymore
			readDescription = false;
		} else if (!readDescription) {
			// If we are not reading the description, we are currently reading a multiline tag
			const commentMatch = line.match(/^\s*\*\s*/);
			if (commentMatch != null) {
				currentTag += '\n' + line.substr(commentMatch[0].length);
			}
		} else {
			// Read everything after "*" into the description if we are currently reading the description

			// If we are on the first line, add everything after "/*"
			const startLineMatch = line.match(/^\s*\/\*\*/);
			if (startLineMatch != null) {
				description += line.substr(startLineMatch[0].length);
			}

			// Add everything after "*" into the current description
			const commentMatch = line.match(/^\s*\*\s*/);
			if (commentMatch != null) {
				if (description.length > 0) {
					description += '\n';
				}
				description += line.substr(commentMatch[0].length);
			}
		}
	}

	// Commit a tag if we were currently parsing one
	commitCurrentTag();

	if (description.length === 0 && tags.length === 0) {
		return undefined;
	}

	return {
		description: unescapeJSDoc(description),
		tags,
	};
}

/**
 * Certain characters as "@" can be escaped in order to prevent Typescript from
 * parsing it as a jsdoc tag. This function unescapes these characters.
 * @param str
 */
function unescapeJSDoc(str: string): string {
	return str.replace(/\\@/, '@');
}
