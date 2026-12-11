export interface FindBestMatchOptions<T> {
	threshold?: number;
	caseSensitive?: boolean;
	matchKey: keyof T;
}

/**
 * Finds the best match between a string and elements in a list.
 * The similarity is calculated from the Levenshtein distance between the strings.
 */
export function findBestMatch<T extends string | object>(
	find: string,
	elements: T[],
	options: FindBestMatchOptions<T>,
): T | undefined {
	return findClosestMatch(
		find,
		elements,
		(element) => String(element[options.matchKey]),
		options.caseSensitive ?? false,
		options.threshold ?? 0.5,
	);
}

export function findBestStringMatch(
	find: string,
	elements: string[],
	{ caseSensitive = true, threshold = 0.5 }: Omit<FindBestMatchOptions<string>, 'matchKey'> = {},
): string | undefined {
	return findClosestMatch(find, elements, (element) => element, caseSensitive, threshold);
}

/**
 * Returns the element with the highest similarity to "find" that passes the threshold,
 * or undefined if none does. Ties resolve to the first element in the list.
 */
function findClosestMatch<T>(
	find: string,
	elements: T[],
	getKey: (element: T) => string,
	caseSensitive: boolean,
	threshold: number,
): T | undefined {
	if (find.length === 0 || elements.length === 0) {
		return undefined;
	}

	const needle = caseSensitive ? find : find.toLowerCase();
	let closest: T | undefined;
	let closestSimilarity = -1;

	for (const element of elements) {
		const candidate = caseSensitive ? getKey(element) : getKey(element).toLowerCase();
		const similarity =
			candidate.length === 0
				? 0
				: 1 - levenshteinDistance(needle, candidate) / Math.max(needle.length, candidate.length);
		if (similarity > closestSimilarity) {
			closestSimilarity = similarity;
			closest = element;
		}
	}

	return closestSimilarity >= threshold ? closest : undefined;
}

function levenshteinDistance(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	let previous = Array.from({ length: n + 1 }, (_, j) => j);
	let current = Array.from<number>({ length: n + 1 });
	for (let i = 1; i <= m; i++) {
		current[0] = i;
		for (let j = 1; j <= n; j++) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
			);
		}
		[previous, current] = [current, previous];
	}
	return previous[n];
}
