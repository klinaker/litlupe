package io.github.litlupe

internal fun String.ranges(
    token: String,
    prefix: String = "",
) = Regex(Regex.escape(prefix + token))
    .findAll(this)
    .map {
        "${it.range.first + prefix.length}..${it.range.last + 1}"
    }.toList()

// Match the complete set of occurrences so a duplicate or a stale range also fails.
internal fun String.hasHighlights(
    ranges: List<String>,
    message: String,
    severity: String = "WARNING",
    source: String = "LSP",
): Boolean {
    val matches = lines().filter { it.substringAfter(' ').startsWith(message) }
    return matches.all { it.endsWith("\t$severity\t$source") } &&
        matches.map { it.substringBefore(' ') }.sorted() == ranges.sorted()
}

internal fun String.nativeWarning(
    text: String,
    token: String,
) = token in text &&
    hasHighlights(text.ranges(token), "Attribute $token is not allowed here", source = "HtmlUnknownAttribute")

internal fun String.noNativeWarning(
    text: String,
    token: String,
): Boolean {
    val ranges = text.ranges(token).toSet()
    return hasHighlights(emptyList(), "Attribute $token is not allowed here", source = "HtmlUnknownAttribute") &&
        lines().none { line ->
            line.endsWith("\tHtmlUnknownAttribute") && line.substringBefore(' ') in ranges
        }
}
