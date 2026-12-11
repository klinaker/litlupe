import { readFileSync } from 'fs';

import type { AnalyzerFlavor } from './flavors/analyzer-flavor.js';

import { customElementFlavor } from './flavors/custom-element/custom-element-flavor.js';
import { jsDocFlavor } from './flavors/js-doc/js-doc-flavor.js';
import { jsxFlavor } from './flavors/jsx/jsx-flavor.js';
import { litElementFlavor } from './flavors/lit-element/lit-element-flavor.js';
import { lwcFlavor } from './flavors/lwc/lwc-flavor.js';

function readPackageVersion(): string {
	const { version } = JSON.parse(
		readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
	) as { version?: string };
	if (typeof version !== 'string') {
		throw new Error(`Could not find package.json with a version from ${import.meta.url}`);
	}
	return version;
}

export const VERSION = readPackageVersion();

export const DEFAULT_FLAVORS: AnalyzerFlavor[] = [
	litElementFlavor,
	lwcFlavor,
	customElementFlavor,
	jsDocFlavor,
	jsxFlavor,
];
