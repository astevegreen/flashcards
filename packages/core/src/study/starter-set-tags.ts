import type { CollectionState } from '../events/replay.ts';
import type { StarterDeckUpgradedPayload, UnknownEvent } from '../events/types.ts';
import { compareEventOrder } from '../events/event-order.ts';
import { tagKey } from '../tags/index.ts';
import type { CardFilter } from './filter.ts';
import { normalizeCardFilter } from './filter-normalize.ts';

/**
 * Study Sets saved before a starter-deck upgrade replaced the deck's tags (`tag_renames` of
 * `StarterDeckUpgraded`) still name the old ones. They are read with the new tags as well; nothing
 * is written, so an edit of the set made on another device can never be overwritten, and an older
 * version, which shows the old tags, still finds them.
 */
export interface StarterTagRenames {
  ev: UnknownEvent;
  deckId: string;
  /** Old tag key -> new tag key. */
  renames: ReadonlyMap<string, string>;
}

/** The renames a `StarterDeckUpgraded` event records, read defensively; undefined for none. */
function readRenames(ev: UnknownEvent): StarterTagRenames | undefined {
  const p = ev.payload as Partial<StarterDeckUpgradedPayload> | null;
  const raw: unknown = p?.tag_renames;
  if (typeof p?.deck_id !== 'string' || typeof ev.hlc !== 'string') return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const renames = new Map<string, string>();
  for (const [from, to] of Object.entries(raw)) {
    if (typeof to === 'string' && tagKey(from) && tagKey(to)) renames.set(tagKey(from), tagKey(to));
  }
  return renames.size > 0 ? { ev, deckId: p.deck_id, renames } : undefined;
}

/** Every recorded rename, in event order, so the result is the same whatever arrived first. */
export function starterTagRenames(state: CollectionState): StarterTagRenames[] {
  return state.unknownEvents
    .filter((ev) => ev.type === 'StarterDeckUpgraded')
    .flatMap((ev) => readRenames(ev) ?? [])
    .sort((a, b) => compareEventOrder(a.ev, b.ev));
}

/**
 * `filter` with the new tags beside the old ones it names: a word whose tags the user changed, one
 * they added, and other decks may still use the old ones. "All of these tags" can't ask for either
 * of two tags: one tag becomes "any of" the old and the new, several are swapped when the filter
 * is about this deck alone, and left as they are when it reaches other decks.
 */
function renameFilterTags(
  filter: CardFilter,
  { deckId, renames }: Pick<StarterTagRenames, 'deckId' | 'renames'>,
): CardFilter {
  const { categories, deckIds = [] } = filter;
  if (categories === undefined || (deckIds.length > 0 && !deckIds.includes(deckId))) return filter;
  const keys = categories.tags.map(tagKey);
  if (!keys.some((key) => renames.has(key))) return filter;
  const renamed = keys.map((key) => renames.get(key) ?? key);
  const several = categories.mode === 'all' && keys.length > 1;
  if (several && deckIds.length !== 1) return filter;
  const mode = categories.mode === 'all' && !several ? 'any' : categories.mode;
  const tags = [...new Set(several ? renamed : [...keys, ...renamed])];
  return normalizeCardFilter({ ...filter, categories: { mode, tags } });
}

/** A Study Set's filter as saved by `savedBy`, with the tags replaced since. */
export function withStarterTagRenames(
  filter: CardFilter,
  savedBy: UnknownEvent,
  all: readonly StarterTagRenames[],
): CardFilter {
  return all
    .filter(({ ev }) => compareEventOrder(savedBy, ev) < 0)
    .reduce((read, renames) => renameFilterTags(read, renames), filter);
}
