import type { CollectionState } from '../events/replay.ts';
import type { Card } from '../model/types.ts';
import { cardFilterToStatsFilter } from '../study/custom-study.ts';
import {
  compareHardestCards,
  countAgain,
  filterCards,
  isCardFilterEmpty,
  type CardFilterContext,
} from '../study/filter.ts';
import { normalizeCardFilter } from '../study/filter-normalize.ts';
import {
  computeCollectionStats,
  type CollectionStats,
  type CollectionStatsOptions,
} from './stats.ts';

/**
 * Phase 11 statistics for a Phase 9 `CardFilter` (decks, categories, card state, performance).
 * The single entry point shared by the Stats screen and MCP `get_stats`, so both report the same
 * numbers for the same filter: the filter is normalized, then compiled by `cardFilterToStatsFilter`
 * (the same card selection as Browse and Study). An empty filter covers the whole collection.
 */
export function computeFilteredCollectionStats(
  state: CollectionState,
  rawFilter: unknown,
  options: Omit<CollectionStatsOptions, 'filter'>,
): CollectionStats {
  const filter = normalizeCardFilter(rawFilter);
  if (isCardFilterEmpty(filter)) return computeCollectionStats(state, options);
  const ctx = {
    nowMs: options.nowMs,
    tzOffsetMinutes: options.tzOffsetMinutes,
    ...(options.dayStartHour === undefined ? {} : { dayStartHour: options.dayStartHour }),
  };
  return computeCollectionStats(state, {
    ...options,
    filter: cardFilterToStatsFilter(state, filter, ctx),
  });
}

/** Default number of rows in the Stats screen "Hardest cards" list and of MCP `get_weak_cards`. */
export const HARDEST_CARDS_DEFAULT_LIMIT = 20;

/**
 * The hardest reviewed cards of a Phase 9 `CardFilter` selection (lapses desc, stability asc,
 * difficulty desc, card id: `compareHardestCards`, the Trouble cards ranking), for MCP
 * `get_weak_cards`. A filter's own `performance.hardest` still caps the result when it is smaller
 * than `limit`. The Stats screen lists missed cards only: {@link computeMostMissedCards}.
 */
export function computeHardestCards(
  state: CollectionState,
  rawFilter: unknown,
  ctx: CardFilterContext,
  limit: number = HARDEST_CARDS_DEFAULT_LIMIT,
): Card[] {
  const filter = normalizeCardFilter(rawFilter);
  const cap = Math.max(1, Math.floor(limit));
  const hardest = Math.min(cap, filter.performance?.hardest ?? cap);
  return filterCards(state, { ...filter, performance: { ...filter.performance, hardest } }, ctx);
}

export interface MissedCard {
  card: Card;
  /** Active (not undone) Again answers, misses while still learning included. */
  missed: number;
}

/**
 * The Stats screen "Hardest cards": the cards of a filter answered Again at least once, most misses
 * first, then the `compareHardestCards` order. Counts every miss, unlike `schedule.lapses`, which
 * leaves out a miss on a card still being learned.
 */
export function computeMostMissedCards(
  state: CollectionState,
  rawFilter: unknown,
  ctx: CardFilterContext,
  limit: number = HARDEST_CARDS_DEFAULT_LIMIT,
): MissedCard[] {
  return filterCards(state, normalizeCardFilter(rawFilter), ctx)
    .map((card) => ({ card, missed: countAgain(state, card, ctx, undefined).total }))
    .filter((row) => row.missed > 0)
    .sort((a, b) => b.missed - a.missed || compareHardestCards(a.card, b.card))
    .slice(0, Math.max(1, Math.floor(limit)));
}
