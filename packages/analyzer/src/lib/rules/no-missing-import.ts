import { basename, dirname, posix } from 'path';

import type { RuleModule } from '../analyze/types/rule/rule-module.js';

import { isCustomElementTagName } from '../analyze/util/is-valid-name.js';
import { rangeFromHtmlNode } from '../analyze/util/range-util.js';

/**
 * This rule makes sure that all custom elements used are imported in a given file.
 */
const rule: RuleModule = {
	id: 'no-missing-import',
	meta: {
		priority: 'low',
	},
	visitHtmlNode(htmlNode, context) {
		const { htmlStore, config, definitionStore, dependencyStore, file } = context;

		// Return if the html tag doesn't exists or if the html tag doesn't have a declaration
		const htmlTag = htmlStore.getHtmlTag(htmlNode);
		if (htmlTag == null) {
			return;
		}

		// Only check if custom elements have been imported.
		const isCustomElement = isCustomElementTagName(htmlNode.tagName);
		if (!isCustomElement) {
			return;
		}

		// Return if this is listed as one of the always present `globalTags` in the config
		const isGlobalTag = context.config.globalTags.includes(htmlNode.tagName);
		if (isGlobalTag) {
			return;
		}

		// Don't continue if this tag name doesn't have a definition.
		// If the html tag doesn't have a definition we won't know how to import it.
		// A map can describe the class even when the runtime constructor comes from a factory.
		const definitions = definitionStore.getDefinitionsForTagName(htmlNode.tagName);
		const definition = definitions.findLast((d) => d.hasRegistration) ?? definitions.at(-1);
		if (definition == null) {
			return;
		}

		// Check if the tag name has been imported in the file of the template.
		const isDefinitionImported = dependencyStore.hasTagNameBeenImported(
			file.fileName,
			htmlNode.tagName,
			definition.hasRegistration,
		);

		// Report diagnostic if the html tag hasn't been imported.
		if (!isDefinitionImported) {
			const explicitExtensions = context.operation.usesExplicitImportExtensions?.() ?? false;
			context.report({
				location: rangeFromHtmlNode(htmlNode),
				message: `Missing import for <${htmlNode.tagName}>`,
				suggestion: config.dontSuggestConfigChanges
					? undefined
					: `You can disable this check by disabling the 'no-missing-import' rule.`,
				fix: () => {
					const importPath = getRelativePathForImport(
						file.fileName,
						definition.sourceFile.fileName,
						explicitExtensions,
					);

					return {
						message: `Import <${definition.tagName}> from module "${importPath}"`,
						actions: [
							{
								kind: 'import',
								path: importPath,
								file: context.file,
							},
						],
					};
				},
			});
		}
	},
};

export default rule;

/**
 * Returns a relative path from a file path to another file path.
 * This path can be used in an import statement.
 * @param fromFileName
 * @param toFileName
 * @param explicitExtensions
 */
function getRelativePathForImport(
	fromFileName: string,
	toFileName: string,
	explicitExtensions = false,
): string {
	const relativeDir = posix.relative(dirname(fromFileName), dirname(toFileName));
	const base = basename(toFileName);
	const filenameWithoutExt = base.replace(/(?:\.d)?\.[^/.]+$/, '');
	const prefix = relativeDir.startsWith('../') ? '' : './';
	const rawPath = `${prefix}${relativeDir ? `${relativeDir}/` : ''}${filenameWithoutExt}`;
	if (rawPath.includes('node_modules/')) {
		return rawPath.replace(/^.*node_modules\//, '').replace(/\/index$/, '');
	}
	return explicitExtensions ? `${rawPath}${jsExtensionFor(base)}` : rawPath.replace(/\/index$/, '');
}

function jsExtensionFor(fileName: string): string {
	if (/\.(?:(?:d\.)?mts|mjs)$/i.test(fileName)) {
		return '.mjs';
	}
	if (/\.(?:(?:d\.)?cts|cjs)$/i.test(fileName)) {
		return '.cjs';
	}
	return '.js';
}
