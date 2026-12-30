import {
  isTagInSubtree,
  normalizeTagText,
  TAG_HIERARCHY_SEPARATOR,
  tagKey,
} from '../tags/index.ts';
import { splitTagCell } from './tag-cell.ts';

/**
 * What a column of tags is called. A "Lesson" column says what its values are, so they are stored
 * under its name: `3` becomes `Lesson::3`. A column called "Tags" or "Category 1" says nothing
 * more than that, so its values stay as they are.
 */

/** Header words of a plain tag column, `|`-separated (see {@link normalizeHeader}). */
export const PLAIN_TAG_HEADERS =
  'tag|tags|labels|category|categories|태그|카테고리|분류|タグ|カテゴリ|カテゴリー|分類|标签|分类';

/** Header words of a tag column whose name is worth keeping, `|`-separated. */
export const NAMED_TAG_HEADERS =
  'topic|topics|level|lesson|unit|chapter|group|section|deck|subdeck|theme|pos|part of speech|type|주제|단원|레벨|등급|품사|과|品詞|词性';

const PLAIN = new Set(PLAIN_TAG_HEADERS.split('|'));
const NAMED = new Set(NAMED_TAG_HEADERS.split('|'));

/** NFC, lowercase, single spaces, `_`/`-` as spaces, outer brackets/colons dropped. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFC')
    .toLowerCase()
    .replaceAll(/[_-]+/g, ' ')
    .replaceAll(/[():：]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** `category 2` / `category2` / `예문1` -> `category` / `예문` (the trailing number dropped). */
export function headerBase(norm: string): string {
  let end = norm.length;
  while (end > 0 && isAsciiDigit(norm[end - 1] ?? '')) end -= 1;
  return norm.slice(0, end).trim();
}

function isAsciiDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

/** Whether a header names a tag column whose name is worth keeping (`Lesson`, `Topic 2`). */
export function isNamedTagHeader(header: string): boolean {
  const norm = normalizeHeader(header);
  return NAMED.has(norm) || NAMED.has(headerBase(norm));
}

/**
 * The parent tag for the values of a column with this header, in the header's own spelling, or
 * `undefined` when they stay plain. `Topic 1` and `Topic 2` are both `Topic`. Characters that
 * would split or nest the tag (`,` `;` `\` `:`) become spaces.
 */
export function columnTagParent(header: string): string | undefined {
  const norm = normalizeHeader(header);
  if (PLAIN.has(norm) || PLAIN.has(headerBase(norm))) return undefined;
  const name = header
    .normalize('NFC')
    .replaceAll(/[_,;:：\\]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (!NAMED.has(headerBase(norm))) return name || undefined;
  // `Topic (1)` and `Topic-1` are `Topic` too.
  let base = headerBase(name.replaceAll(/[()]/g, ' ').trim());
  while (base.endsWith('-')) base = base.slice(0, -1).trim();
  return base || undefined;
}

/**
 * The tags of one cell, under `parent` when the column has one. A value that already starts with
 * the parent keeps its spelling. `existing` are the tags of the note this row updates: a value it
 * already has as a plain tag stays plain, so importing a table again never retags its cards.
 */
export function columnTags(
  value: string,
  parent: string | undefined,
  existing: readonly string[] = [],
): string[] {
  const tags = splitTagCell(value).map(normalizeTagText).filter(Boolean);
  if (!parent) return tags;
  const parentKey = tagKey(parent);
  const had = new Set(existing.map(tagKey));
  return tags.map((tag) => {
    const key = tagKey(tag);
    if (isTagInSubtree(key, parentKey)) return tag;
    const named = `${parent}${TAG_HIERARCHY_SEPARATOR}${tag}`;
    return had.has(key) && !had.has(tagKey(named)) ? tag : named;
  });
}
