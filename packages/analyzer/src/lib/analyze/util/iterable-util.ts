export function* iterableMap<T, U>(iterable: Iterable<T>, map: (item: T) => U): Iterable<U> {
	for (const item of iterable) {
		yield map(item);
	}
}

export function* iterableFilter<T>(
	iterable: Iterable<T>,
	filter: (item: T) => boolean,
): Iterable<T> {
	for (const item of iterable) {
		if (filter(item)) {
			yield item;
		}
	}
}

export function iterableFind<T>(iterable: Iterable<T>, match: (item: T) => boolean): T | undefined {
	for (const item of iterable) {
		if (match(item)) {
			return item;
		}
	}
	return;
}

export function iterableDefined<T>(iterable: (T | undefined | null)[]): T[] {
	return iterable.filter((i): i is T => i != null);
}

export function iterableFirst<T>(
	iterable: Iterator<T> | Set<T> | Map<unknown, T> | undefined,
): T | undefined {
	if (iterable == null) {
		return iterable;
	}

	if (iterable instanceof Map || iterable instanceof Set) {
		return iterableFirst(iterable.values());
	}

	return iterable.next().value;
}
