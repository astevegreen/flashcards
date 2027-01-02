import type { CollectionState } from '../events/replay.ts';
import type { Note } from '../model/types.ts';
import {
  filterCards,
  compileCategoryCriterion,
  type CardFilter,
  type CardFilterContext,
  type PerformanceCriterion,
} from './filter.ts';
import { hasCardLevelCriteria, normalizeCardFilter } from './filter-normalize.ts';
import { compareCodeUnits } from '../compare.ts';
import {
  collectNoteTags,
  TAG_HIERARCHY_SEPARATOR,
  tagLabel,
  type SpellingPool,
} from '../tags/index.ts';

/*
 * The parts of the Phase 9 filter model only Browse, Stats and the filter panels use: built-in
 * presets, the note-level view and the category list. Kept apart from `filter.ts`, which the
 * study queue imports, so they stay out of the initial study-screen chunk (§8).
 */

function normalizeTag(tag: string): string {
  return tag.normalize('NFC').trim().toLowerCase();
}

export type BuiltinFilterPresetId = 'trouble-cards' | 'failed-this-week';

export interface BuiltinFilterPreset {
  id: BuiltinFilterPresetId;
  name: string;
  description: string;
  /** Performance criteria merged onto the chosen decks / categories. */
  performance: PerformanceCriterion;
}

export const BUILTIN_FILTER_PRESETS: readonly BuiltinFilterPreset[] = [
  {
    id: 'trouble-cards',
    name: 'Trouble cards',
    description: 'The 50 hardest cards you have missed at least once.',
    performance: { minAgainCount: 1, hardest: 50 },
  },
  {
    id: 'failed-this-week',
    name: 'Failed this week',
    description: 'Cards you rated Again in the last 7 days.',
    performance: { failedWithinDays: 7 },
  },
];

/** Applies a built-in preset on top of a base selection (decks, categories, states are kept). */
export function applyFilterPreset(base: CardFilter, presetId: BuiltinFilterPresetId): CardFilter {
  const preset = BUILTIN_FILTER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return normalizeCardFilter(base);
  return normalizeCardFilter({ ...base, performance: { ...preset.performance } });
}

/**
 * True when the note's deck is one the collection shows. A note a device wrote into a deck after
 * another device deleted it (before the delete reached it) is newer than the tombstone, so replay
 * keeps it, but its deck stays hidden and it has no cards: the note-level views leave it out.
 */
export function isNoteInShownDeck(state: CollectionState, note: Note): boolean {
  return state.decks.has(note.deck_id);
}

/**
 * Note-level view for Browse: a note matches when its deck and categories match and, if the
 * filter has card-level criteria, at least one of its cards matches. With `archived: true`
 * only archived notes are considered (they have no cards, so only deck / category apply).
 */
export function filterNoteIds(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
  options: { archived?: boolean } = {},
): Set<string> {
  const out = new Set<string>();
  const deckSet = filter.deckIds && filter.deckIds.length > 0 ? new Set(filter.deckIds) : null;
  const cardLevel = hasCardLevelCriteria(filter);
  const wantArchived = options.archived === true;

  if (cardLevel && !wantArchived) {
    for (const card of filterCards(state, filter, ctx)) out.add(card.note_id);
    return out;
  }
  const matchesTags = compileCategoryCriterion(filter.categories);
  for (const note of state.notes.values()) {
    if (note.archived !== wantArchived || !isNoteInShownDeck(state, note)) continue;
    if (deckSet && !deckSet.has(note.deck_id)) continue;
    if (!matchesTags(note.tags.map(normalizeTag))) continue;
    out.add(note.id);
  }
  return out;
}

export interface CategoryCount {
  /** Lowercased tag; hierarchy parents (`grammar` for `grammar::particles`) are listed too. */
  tag: string;
  /** The tag as notes spell it (`Grammar::Particles`), for showing; `tag` is what filters use. */
  label?: string;
  noteCount: number;
}

/** Every category used by active notes (optionally limited to decks), with note counts. */
export function listCategories(
  state: CollectionState,
  options: { deckIds?: readonly string[] } = {},
): CategoryCount[] {
  const deckSet = options.deckIds && options.deckIds.length > 0 ? new Set(options.deckIds) : null;
  const counts = new Map<string, number>();
  const spellings: SpellingPool = new Map();
  for (const note of state.notes.values()) {
    if (note.archived || !isNoteInShownDeck(state, note)) continue;
    if (deckSet && !deckSet.has(note.deck_id)) continue;
    for (const tag of collectNoteTags(note, spellings).withParents) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, noteCount]) => ({
      tag,
      label: tagLabel(tag, tag.split(TAG_HIERARCHY_SEPARATOR).length, spellings),
      noteCount,
    }))
    .sort((a, b) => compareCodeUnits(a.tag, b.tag));
}
