import { readFileSync } from 'fs';

export type LitHtmlAttributeModifier = '.' | '?' | '@';

export const LIT_HTML_PROP_ATTRIBUTE_MODIFIER = '.';

export const LIT_HTML_BOOLEAN_ATTRIBUTE_MODIFIER = '?';

export const LIT_HTML_EVENT_LISTENER_ATTRIBUTE_MODIFIER = '@';

export const DIAGNOSTIC_SOURCE = 'litlupe';

export const TS_IGNORE_FLAG = '@ts-ignore';

function readPackageVersion(): string {
	const { version } = JSON.parse(
		readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
	) as { version?: string };
	if (typeof version !== 'string') {
		throw new Error(`Could not find package.json with a version from ${import.meta.url}`);
	}
	return version;
}

export const VERSION = readPackageVersion();

export const MAX_RUNNING_TIME_PER_OPERATION = 150; // Default to small timeouts. Opt in to larger timeouts where necessary.
