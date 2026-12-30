/**
 * A tag as the app shows it: `Topic::Food & drink` reads "Topic › Food & drink". Only for reading:
 * text boxes that take a tag keep its real spelling, since that is what gets saved.
 */
export function tagText(tag: string): string {
  return tag.replaceAll('::', ' › ');
}

/** True when `tag` contains the search text, typed either with `::` or the way it is shown. */
export function tagMatches(tag: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  const lower = tag.toLowerCase();
  return lower.includes(needle) || tagText(lower).includes(needle);
}
