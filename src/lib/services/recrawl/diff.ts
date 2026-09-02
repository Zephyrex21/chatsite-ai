/**
 * Collapses whitespace differences (a re-wrapped paragraph, a changed
 * indentation level, a trailing-space edit) so they don't register as a
 * content change — only differences in the actual words/characters
 * present do.
 */
function normalizeForComparison(markdown: string): string {
  return markdown.replace(/\s+/g, ' ').trim();
}

/**
 * Deliberately a plain "did the normalized text change at all" check,
 * not a real diff algorithm (no Levenshtein distance, no
 * line-by-line/word-by-word diff, no change percentage). At this scale
 * — one page's markdown, checked once a day by a scheduled recheck —
 * a full diff algorithm's added complexity buys very little: the
 * caller (RecrawlService) only needs a yes/no "should this be flagged
 * as changed", not a rendered diff view. If a "what actually changed"
 * view turns out to matter later, that's an additive feature on top of
 * this, not a reason to have built one here first.
 */
export function hasContentChanged(oldMarkdown: string, newMarkdown: string): boolean {
  return normalizeForComparison(oldMarkdown) !== normalizeForComparison(newMarkdown);
}
