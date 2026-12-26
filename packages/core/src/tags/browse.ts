import type { CollectionState } from '../events/replay.ts';
import { compareHlc } from '../hlc.ts';
import type { Note } from '../model/types.ts';
import { stripCloze } from '../parsers/cloze.ts';
import { stripRuby } from '../parsers/ruby.ts';
import {
  filterCards,
  matchesCategoryCriterion,
  type CardFilter,
  type CardFilterContext,
} from '../study/filter.ts';
import { filterNoteIds } from '../study/filter-lists.ts';

/**
 * Note ids Browse shows for a filter. Same as {@link filterNoteIds}, plus one Browse rule: the
 * "Due today" state means cards Study would show today, so suspended cards never count as due
 * (unless the filter also asks for suspended cards).
 */
export function filterBrowseNoteIds(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
  options: { archived?: boolean } = {},
): Set<string> {
  const states = filter.states ?? [];
  const excludeSuspended =
    ctx.excludeSuspended === true || (states.includes('due') && !states.includes('suspended'));
  return filterNoteIds(
    state,
    filter,
    excludeSuspended ? { ...ctx, excludeSuspended } : ctx,
    options,
  );
}

/**
 * Search text folded for comparison (the Browse search box normalization): NFKC, so full-width
 * IME input (`＃`, `ＡＢＣ`) and half-width katakana compare as their plain forms, then lowercased.
 * Pure printable ASCII is already NFKC-normalized, so skip the ICU normalize call for it.
 */
function foldSearchText(text: string): string {
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) ?? 0;
    if (code < 0x20 || code > 0x7e) {
      return text.normalize('NFKC').toLowerCase();
    }
  }
  return text.toLowerCase();
}

function normalizeSearchText(text: string): string {
  return foldSearchText(text).trim();
}

/** Pre-folded search haystack for a single note's fields, preserving field boundaries via `\0`. */
function buildNoteFieldHaystack(note: Note): string {
  const parts: string[] = [];
  for (const value of Object.values(note.fields)) {
    parts.push(foldSearchText(value));
    if (value.includes('[') || value.includes('{')) {
      const plain = stripCloze(value);
      parts.push(
        foldSearchText(stripRuby(plain, 'bases')),
        foldSearchText(stripRuby(plain, 'readings')),
      );
    }
  }
  return parts.join('\0');
}

/**
 * Reusable search index over a fixed list of notes for responsive typing on 20k+ note collections.
 * Lazy: does zero normalization work until the first non-empty query, then answers subsequent
 * keystrokes with plain substring checks while matching {@link noteMatchesSearchText} identically.
 */
export interface NoteSearchIndex {
  filter(query: string): Note[];
}

function filterIndexedNotesByTag(
  notes: readonly Note[],
  tagsList: readonly (readonly string[] | null)[],
  tag: string,
): Note[] {
  const out: Note[] = [];
  if (tag === '') return out;
  const criterion = { mode: 'any', tags: [tag] } as const;
  for (let i = 0; i < notes.length; i++) {
    const tags = tagsList[i];
    const note = notes[i];
    if (note && tags && matchesCategoryCriterion(tags, criterion)) {
      out.push(note);
    }
  }
  return out;
}

function filterIndexedNotesByText(
  notes: readonly Note[],
  fields: readonly string[],
  tagsList: readonly (readonly string[] | null)[],
  needle: string,
): Note[] {
  const out: Note[] = [];
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note) continue;
    if (fields[i]?.includes(needle) || tagsList[i]?.some((tag) => tag.includes(needle))) {
      out.push(note);
    }
  }
  return out;
}

export function createNoteSearchIndex(notes: readonly Note[]): NoteSearchIndex {
  let haystacks: string[] | null = null;
  let normalizedTags: Array<readonly string[] | null> | null = null;

  const ensureIndex = () => {
    if (haystacks !== null && normalizedTags !== null) return;
    haystacks = new Array<string>(notes.length);
    normalizedTags = new Array<readonly string[] | null>(notes.length);
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (!note) continue;
      haystacks[i] = buildNoteFieldHaystack(note);
      normalizedTags[i] = note.tags.length > 0 ? note.tags.map(normalizeSearchText) : null;
    }
  };

  return {
    filter(query: string): Note[] {
      const q = normalizeSearchText(query);
      if (q === '') return notes as Note[];
      if (q.includes('\0')) {
        return notes.filter((note) => noteMatchesSearchText(note, query));
      }
      ensureIndex();
      const fields = haystacks as string[];
      const tagsList = normalizedTags as Array<readonly string[] | null>;
      return q.startsWith('#')
        ? filterIndexedNotesByTag(notes, tagsList, q.slice(1))
        : filterIndexedNotesByText(notes, fields, tagsList, q);
    },
  };
}

/**
 * Field text match, also against the cloze-stripped text of marked-up fields with ruby reduced
 * to its bases and to its readings, so a phrase spanning several ruby groups matches either way
 * (`私[わたし]は日本[にほん]` matches `わたしはにほん` and `私は日本`).
 */
function fieldMatchesText(value: string, needle: string): boolean {
  if (foldSearchText(value).includes(needle)) return true;
  if (!value.includes('[') && !value.includes('{')) return false;
  const plain = stripCloze(value);
  return (['bases', 'readings'] as const).some((display) =>
    foldSearchText(stripRuby(plain, display)).includes(needle),
  );
}

/**
 * The Browse search box rule: `#tag` matches the category (exact tag or `tag::child`), any other
 * text matches a field (also its ruby / cloze-stripped text) or a tag substring. An empty query
 * matches every note.
 */
export function noteMatchesSearchText(note: Note, query: string): boolean {
  const q = normalizeSearchText(query);
  if (q === '') return true;
  const tags = note.tags.map(normalizeSearchText);
  if (q.startsWith('#')) {
    const tag = q.slice(1);
    return tag !== '' && matchesCategoryCriterion(tags, { mode: 'any', tags: [tag] });
  }
  return (
    Object.values(note.fields).some((value) => fieldMatchesText(value, q)) ||
    tags.some((tag) => tag.includes(q))
  );
}

export interface NoteSearchOptions {
  /** Browse search box text (see {@link noteMatchesSearchText}). */
  query?: string;
  /** Archived notes only (the Browse "Archived" toggle). */
  archived?: boolean;
  /** Maximum notes returned (`total` still counts every match). */
  limit?: number;
}

export interface NoteSearchResult {
  notes: Note[];
  /** Every matching note, before `limit`. */
  total: number;
}

/** Rank of each note: the position of its first card in the filter's hardest-first ranking. */
function hardestNoteRanks(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const card of filterCards(state, filter, ctx)) {
    if (!ranks.has(card.note_id)) ranks.set(card.note_id, ranks.size);
  }
  return ranks;
}

function compareNotesByCreation(a: Note, b: Note): number {
  return a.created_order - b.created_order || compareHlc(a.id, b.id);
}

/**
 * Notes for a Phase 9 filter plus the Browse search text: exactly the notes Browse lists for the
 * same filter and query, in Browse order (creation order), or hardest-first when the filter ranks
 * its `hardest` cards. Used by the MCP `search_notes` tool.
 */
export function searchNotes(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
  options: NoteSearchOptions = {},
): NoteSearchResult {
  const archived = options.archived === true;
  const query = options.query ?? '';
  const matched: Note[] = [];
  for (const id of filterBrowseNoteIds(state, filter, ctx, { archived })) {
    const note = state.notes.get(id);
    if (note && noteMatchesSearchText(note, query)) matched.push(note);
  }
  const ranked = filter.performance?.hardest !== undefined && !archived;
  const ranks = ranked ? hardestNoteRanks(state, filter, ctx) : undefined;
  matched.sort((a, b) =>
    ranks
      ? (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0) || compareNotesByCreation(a, b)
      : compareNotesByCreation(a, b),
  );
  const limit = options.limit;
  const notes =
    limit !== undefined && Number.isFinite(limit) ? matched.slice(0, Math.max(0, limit)) : matched;
  return { notes, total: matched.length };
}
