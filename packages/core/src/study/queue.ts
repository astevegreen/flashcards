import { isReviewActive, type CollectionState } from '../events/replay.ts';
import { listSuspendedCardIds } from '../events/suspension.ts';
import { getNextStudyDayRolloverMs, getStudyDayIndex } from '../fsrs/scheduler.ts';
import type { Card, Deck, StudyOrder } from '../model/types.ts';
import {
  compareSeededRandom,
  compareSourceOrder,
  hashString32,
  resolveReviewOrder,
  studyOrderToNewCardOrder,
} from './card-order.ts';
import {
  filterCardIds,
  isCardFilterEmpty,
  keepHardestDueToday,
  splitHardestCriterion,
  type CardFilter,
} from './filter.ts';
import {
  isCardInRaiseScope,
  isRaiseOnDay,
  listNewCardRaises,
  type NewCardRaise,
} from './new-card-raises.ts';
import { compareCodeUnits } from '../compare.ts';

export { compareCodeUnits };

export interface StudyQueueOptions {
  deckId?: string;
  nowMs: number;
  /** Minutes east of UTC (e.g., `-new Date().getTimezoneOffset()`). */
  tzOffsetMinutes: number;
  /** Optional override for study day rollover hour (defaults to state.preferences.day_start_hour = 4). */
  dayStartHour?: number;
  /**
   * Phase 9 filtered study: only cards matching this filter are queued. The schedule, daily
   * limits and sibling burying are exactly those of the unfiltered queue (no forked FSRS state).
   */
  filter?: CardFilter;
  /**
   * Study-screen session card order. Omitted = the saved defaults: each deck's `new_card_order`
   * for new cards and `preferences.study_order` for reviews. `deck` = new cards in source order,
   * reviews by due; `random` = a reproducible daily shuffle of both. Only the order changes: the
   * selected cards (daily limits, sibling burying) are those of the due-order queue, except which
   * new cards fill the new-card quota. Learning / relearning cards always come first, by due.
   */
  order?: StudyOrder;
}

/**
 * Effective study-day rollover hour for a deck. A deck override of `undefined` or a negative
 * value (the UI's "collection default", since LWW settings can't be unset) falls back to global.
 */
export function resolveDayStartHour(deckOverride: number | undefined, globalHour: number): number {
  return deckOverride !== undefined && deckOverride >= 0 && deckOverride <= 23
    ? deckOverride
    : globalHour;
}

export interface StudyCounts {
  new: number;
  /** Learning / relearning cards due now. */
  learning: number;
  due: number;
  /** Cards in the queue (`learningLater` is not). */
  total: number;
  /** Learning / relearning cards that come back later this study day (omitted when none). */
  learningLater?: number;
}

export interface StudyQueueResult {
  queue: Card[];
  counts: StudyCounts;
  buriedNoteIds: Set<string>;
  /** Earliest due timestamp (Unix ms) among unburied intraday learning/relearning cards due later today. */
  nextLearningDueAt?: number;
}

/** Shared inputs of the queue-building passes. */
interface QueueContext {
  state: CollectionState;
  nowMs: number;
  tzOffsetMinutes: number;
  globalDayStart: number;
  /** Session card order override (see {@link StudyQueueOptions.order}). */
  order?: StudyOrder | undefined;
  /** Suspended card ids, read once per build (P2). */
  suspended: ReadonlySet<string>;
}

function deckDayStart(ctx: QueueContext, deck: Deck): number {
  return resolveDayStartHour(deck.settings.day_start_hour, ctx.globalDayStart);
}

function incrementCount(map: Map<string, number>, key: string, by: number): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/**
 * Ids allowed by a non-empty Phase 9 filter (`allowed: undefined` when every card is eligible),
 * without its `hardest` cap: that one is applied to the due cards only (see {@link keepHardestDue}).
 */
function resolveAllowedCardIds(
  state: CollectionState,
  options: StudyQueueOptions,
): { allowed: Set<string> | undefined; hardest: number | undefined } {
  if (options.filter === undefined || isCardFilterEmpty(options.filter)) {
    return { allowed: undefined, hardest: undefined };
  }
  const { base, hardest } = splitHardestCriterion(options.filter);
  if (isCardFilterEmpty(base)) return { allowed: undefined, hardest };
  const allowed = filterCardIds(state, base, {
    nowMs: options.nowMs,
    tzOffsetMinutes: options.tzOffsetMinutes,
    ...(options.dayStartHour !== undefined ? { dayStartHour: options.dayStartHour } : {}),
    excludeSuspended: true,
  });
  return { allowed, hardest };
}

/**
 * A filter's "hardest N" on the schedule: rank only the cards that passed the due check (learning
 * due now, reviews due today), with the selection's cards already reviewed today holding their
 * slots (see {@link keepHardestDueToday}), so the session stays at N cards a day. New cards never
 * rank (like `hardest` in `filterCards`, which skips unreviewed cards).
 */
function keepHardestDue(
  eligible: EligibleCards,
  hardest: number,
  selectionReviewedToday: ReadonlySet<string>,
): void {
  const keep = keepHardestDueToday(
    [...eligible.learningCards, ...eligible.dueCards],
    hardest,
    selectionReviewedToday,
  );
  eligible.learningCards = eligible.learningCards.filter((c) => keep.has(c.id));
  eligible.dueCards = eligible.dueCards.filter((c) => keep.has(c.id));
  eligible.newCardsByDeck.clear();
}

/** The cards reviewed today that the queue's scope and filter (without `hardest`) select. */
function selectionReviewedToday(
  ctx: QueueContext,
  activity: TodayActivity,
  deckId: string | undefined,
  allowedCardIds: Set<string> | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const cardId of activity.reviewedCardIdsToday) {
    const card = ctx.state.cards.get(cardId);
    if (card && eligibleDeckOf(ctx, card, deckId, allowedCardIds)) out.add(cardId);
  }
  return out;
}

/** What today's active (not undone) reviews of a deck's cards have already consumed. */
interface TodayActivity {
  /** Notes with a card reviewed today: their siblings are buried. */
  reviewedNoteIdsToday: Set<string>;
  /** Cards with an active review today (the per-day `hardest` cap counts these). */
  reviewedCardIdsToday: Set<string>;
  reviewsTodayByDeck: Map<string, number>;
  newCardsStartedTodayByDeck: Map<string, number>;
  /** New cards first studied today with their first active review time (extra-new-card pools). */
  startedToday: Array<{ card: Card; at: number }>;
}

/** Active reviews of one card on study day `todayIndex`, plus whether its first ever active review was today. */
function summarizeCardReviewsToday(
  ctx: QueueContext,
  card: Card,
  dayStart: number,
  todayIndex: number,
): { activeCountToday: number; startedToday: boolean; firstActiveReviewTime: number } {
  const { state, tzOffsetMinutes } = ctx;
  let firstActiveReviewTime = Infinity;
  let activeCountToday = 0;
  for (const r of state.reviewsByCard.get(card.id) ?? []) {
    if (!isReviewActive(state, r, card.deck_id)) continue;
    if (r.reviewed_at < firstActiveReviewTime) {
      firstActiveReviewTime = r.reviewed_at;
    }
    if (getStudyDayIndex(r.reviewed_at, tzOffsetMinutes, dayStart) === todayIndex) {
      activeCountToday += 1;
    }
  }
  const startedToday =
    firstActiveReviewTime < Infinity &&
    getStudyDayIndex(firstActiveReviewTime, tzOffsetMinutes, dayStart) === todayIndex;
  return { activeCountToday, startedToday, firstActiveReviewTime };
}

function collectTodayActivity(ctx: QueueContext): TodayActivity {
  const { state } = ctx;
  const activity: TodayActivity = {
    reviewedNoteIdsToday: new Set(),
    reviewedCardIdsToday: new Set(),
    reviewsTodayByDeck: new Map(),
    newCardsStartedTodayByDeck: new Map(),
    startedToday: [],
  };
  for (const card of state.cards.values()) {
    // `last_reviewed_at` is the card's latest active review (replay), so a card last reviewed
    // before today has no review today: skip it without walking its history (P2).
    const lastReviewedAt = card.last_reviewed_at;
    if (lastReviewedAt === undefined) continue;
    const deck = state.decks.get(card.deck_id);
    if (!deck || deck.archived) continue;
    const dayStart = deckDayStart(ctx, deck);
    const todayIndex = getStudyDayIndex(ctx.nowMs, ctx.tzOffsetMinutes, dayStart);
    if (getStudyDayIndex(lastReviewedAt, ctx.tzOffsetMinutes, dayStart) < todayIndex) continue;
    const { activeCountToday, startedToday, firstActiveReviewTime } = summarizeCardReviewsToday(
      ctx,
      card,
      dayStart,
      todayIndex,
    );
    if (activeCountToday === 0) continue;
    activity.reviewedNoteIdsToday.add(card.note_id);
    activity.reviewedCardIdsToday.add(card.id);
    incrementCount(activity.reviewsTodayByDeck, card.deck_id, activeCountToday);
    if (startedToday) {
      incrementCount(activity.newCardsStartedTodayByDeck, card.deck_id, 1);
      activity.startedToday.push({ card, at: firstActiveReviewTime });
    }
  }
  return activity;
}

/** Cards eligible today, grouped before limits and in-queue sibling burying apply. */
interface EligibleCards {
  learningCards: Card[];
  dueCards: Card[];
  newCardsByDeck: Map<string, Card[]>;
  buriedNoteIds: Set<string>;
  /** Learning cards due later this study day; not queued yet. */
  learningLater: number;
  nextLearningDueAt?: number;
}

/** The card's deck when the card may be queued at all (scope, filter, suspension, archive). */
function eligibleDeckOf(
  ctx: QueueContext,
  card: Card,
  deckId: string | undefined,
  allowedCardIds: Set<string> | undefined,
): Deck | undefined {
  const { state } = ctx;
  if (deckId !== undefined && card.deck_id !== deckId) return undefined;
  if (allowedCardIds !== undefined && !allowedCardIds.has(card.id)) return undefined;
  if (card.empty === true || ctx.suspended.has(card.id)) return undefined;
  const deck = state.decks.get(card.deck_id);
  if (!deck || deck.archived) return undefined;
  const note = state.notes.get(card.note_id);
  if (!note || note.archived) return undefined;
  return deck;
}

/**
 * Learning or Relearning: due now (or within the current study day if already in a learning
 * step). A card already in learning today is NOT buried against itself; only siblings are buried.
 */
function placeLearningCard(
  ctx: QueueContext,
  card: Card,
  dayStart: number,
  reviewedNoteIdsToday: Set<string>,
  out: EligibleCards,
): void {
  const { nowMs, tzOffsetMinutes } = ctx;
  const wasThisCardReviewedToday =
    card.last_reviewed_at !== undefined &&
    getStudyDayIndex(card.last_reviewed_at, tzOffsetMinutes, dayStart) ===
      getStudyDayIndex(nowMs, tzOffsetMinutes, dayStart);
  if (!wasThisCardReviewedToday && reviewedNoteIdsToday.has(card.note_id)) {
    out.buriedNoteIds.add(card.note_id);
    return;
  }
  const due = card.schedule.due;
  if (due <= nowMs) {
    out.learningCards.push(card);
    return;
  }
  const endOfTodayMs = getNextStudyDayRolloverMs(nowMs, tzOffsetMinutes, dayStart);
  if (due >= endOfTodayMs) return;
  out.learningLater += 1;
  out.nextLearningDueAt = Math.min(out.nextLearningDueAt ?? due, due);
}

function placeEligibleCard(
  ctx: QueueContext,
  card: Card,
  deck: Deck,
  reviewedNoteIdsToday: Set<string>,
  out: EligibleCards,
): void {
  const dayStart = deckDayStart(ctx, deck);
  const s = card.schedule;
  if (s.state === 1 || s.state === 3) {
    placeLearningCard(ctx, card, dayStart, reviewedNoteIdsToday, out);
    return;
  }
  // Review and new cards are buried by any sibling reviewed today.
  if (reviewedNoteIdsToday.has(card.note_id)) {
    out.buriedNoteIds.add(card.note_id);
    return;
  }
  if (s.state === 2) {
    const endOfTodayMs = getNextStudyDayRolloverMs(ctx.nowMs, ctx.tzOffsetMinutes, dayStart);
    if (s.due < endOfTodayMs) out.dueCards.push(card);
    return;
  }
  // New card (state === 0)
  const list = out.newCardsByDeck.get(card.deck_id) ?? [];
  list.push(card);
  out.newCardsByDeck.set(card.deck_id, list);
}

function collectEligibleCards(
  ctx: QueueContext,
  deckId: string | undefined,
  allowedCardIds: Set<string> | undefined,
  reviewedNoteIdsToday: Set<string>,
): EligibleCards {
  const out: EligibleCards = {
    learningCards: [],
    dueCards: [],
    newCardsByDeck: new Map(),
    buriedNoteIds: new Set(),
    learningLater: 0,
  };
  const { state } = ctx;
  // One deck's cards from `cardIdsByDeck` instead of walking every card. The walk order never
  // shows in a queue: every list is sorted by a total order.
  const cards =
    deckId === undefined
      ? state.cards.values()
      : [...(state.cardIdsByDeck.get(deckId) ?? [])].map((id) => state.cards.get(id));
  for (const card of cards) {
    const deck = card && eligibleDeckOf(ctx, card, deckId, allowedCardIds);
    if (deck) placeEligibleCard(ctx, card, deck, reviewedNoteIdsToday, out);
  }
  return out;
}

/** Earliest due first, then card id. */
function compareByDue(a: Card, b: Card): number {
  return a.schedule.due - b.schedule.due || compareCodeUnits(a.id, b.id);
}

/** Remaining quota of one extra-new-cards raise while a queue is built. */
interface RaisePool {
  raise: NewCardRaise;
  left: number;
}

/** A raise is at most this far from now when it is on today's study day (any offset / rollover). */
const RAISE_WINDOW_MS = 3 * 86_400_000;

function hasOpenPool(pools: readonly RaisePool[]): boolean {
  return pools.some((p) => p.left > 0);
}

/** First open pool that may take `card` today (deck, categories and study day all match). */
function findRaisePool(
  ctx: QueueContext,
  pools: readonly RaisePool[],
  card: Card,
): RaisePool | undefined {
  if (pools.length === 0) return undefined;
  const { state } = ctx;
  const dayStart = resolveDayStartHour(
    state.decks.get(card.deck_id)?.settings.day_start_hour,
    ctx.globalDayStart,
  );
  const todayIndex = getStudyDayIndex(ctx.nowMs, ctx.tzOffsetMinutes, dayStart);
  return pools.find(
    (p) =>
      p.left > 0 &&
      isRaiseOnDay(p.raise, todayIndex, ctx.tzOffsetMinutes, dayStart) &&
      isCardInRaiseScope(state, p.raise, card),
  );
}

/**
 * Today's extra-new-card pools, each raise spent once for its whole scope. New cards first studied
 * today beyond their deck's normal limit (in first-review order) already used the first matching
 * pool, so the result depends only on the log, never on which deck or filter the queue is for.
 */
function openRaisePools(
  ctx: QueueContext,
  startedToday: ReadonlyArray<{ card: Card; at: number }>,
): RaisePool[] {
  const { state } = ctx;
  const pools = listNewCardRaises(state)
    .filter((r) => Math.abs(r.raisedAt - ctx.nowMs) <= RAISE_WINDOW_MS)
    .map((raise) => ({ raise, left: raise.extra }));
  if (pools.length === 0) return pools;
  const ordered = [...startedToday].sort(
    (a, b) => a.at - b.at || compareCodeUnits(a.card.id, b.card.id),
  );
  const seenByDeck = new Map<string, number>();
  for (const { card } of ordered) {
    const limit = state.decks.get(card.deck_id)?.settings.new_cards_per_day ?? 0;
    const seen = (seenByDeck.get(card.deck_id) ?? 0) + 1;
    seenByDeck.set(card.deck_id, seen);
    if (seen <= limit) continue;
    const pool = findRaisePool(ctx, pools, card);
    if (pool) pool.left -= 1;
  }
  return pools;
}

/** Selected cards plus in-queue sibling burying state (at most one card per note_id). */
interface QueueSelection {
  queuedNoteIds: Set<string>;
  buriedNoteIds: Set<string>;
}

/** Queues `card` unless a sibling is already queued (then its note is buried). */
function tryQueue(selection: QueueSelection, card: Card, into: Card[]): boolean {
  if (selection.queuedNoteIds.has(card.note_id)) {
    selection.buriedNoteIds.add(card.note_id);
    return false;
  }
  selection.queuedNoteIds.add(card.note_id);
  into.push(card);
  return true;
}

/** Due review cards within each deck's `max_reviews_per_day` (counting reviews done today). */
function selectDueCards(
  state: CollectionState,
  dueCards: readonly Card[],
  reviewsTodayByDeck: Map<string, number>,
  selection: QueueSelection,
): Card[] {
  const finalDue: Card[] = [];
  const queuedDueByDeck = new Map<string, number>();
  for (const card of dueCards) {
    if (selection.queuedNoteIds.has(card.note_id)) {
      selection.buriedNoteIds.add(card.note_id);
      continue;
    }
    const deck = state.decks.get(card.deck_id);
    if (!deck) continue;
    const doneToday = reviewsTodayByDeck.get(card.deck_id) ?? 0;
    const queuedForDeck = queuedDueByDeck.get(card.deck_id) ?? 0;
    if (doneToday + queuedForDeck >= deck.settings.max_reviews_per_day) continue;
    tryQueue(selection, card, finalDue);
    queuedDueByDeck.set(card.deck_id, queuedForDeck + 1);
  }
  return finalDue;
}

/**
 * New cards per deck (sorted deck ids) within `new_cards_per_day`, in `new_card_order`, plus
 * custom-study extra new cards today (each raise one pool shared by its decks / categories).
 */
function selectNewCards(
  ctx: QueueContext,
  newCardsByDeck: Map<string, Card[]>,
  activity: TodayActivity,
  selection: QueueSelection,
): Card[] {
  const { state } = ctx;
  const finalNew: Card[] = [];
  const pools = openRaisePools(ctx, activity.startedToday);
  const deckIdsSorted = [...newCardsByDeck.keys()].sort(compareCodeUnits);
  for (const dId of deckIdsSorted) {
    const deck = state.decks.get(dId);
    const candidates = newCardsByDeck.get(dId);
    if (!deck || !candidates) continue;
    const alreadyStarted = activity.newCardsStartedTodayByDeck.get(dId) ?? 0;
    const baseQuota = Math.max(0, deck.settings.new_cards_per_day - alreadyStarted);
    if (baseQuota === 0 && !hasOpenPool(pools)) continue;
    const todayIndex = getStudyDayIndex(ctx.nowMs, ctx.tzOffsetMinutes, deckDayStart(ctx, deck));
    const newCardOrder =
      ctx.order === undefined ? deck.settings.new_card_order : studyOrderToNewCardOrder(ctx.order);
    const seed = newCardOrder === 'random' ? String(todayIndex) : undefined;
    takeNewCards(ctx, state, candidates, seed, { baseQuota, pools }, selection, finalNew);
  }
  return finalNew;
}

type DecoratedCard = [key: number, card: Card];

function compareDecorated(
  a: DecoratedCard,
  b: DecoratedCard,
  tie: (x: Card, y: Card) => number,
): number {
  return a[0] - b[0] || tie(a[1], b[1]);
}

/** Restores the binary min-heap property downward from `index` in `heap[0..size)`. */
function siftDown(
  heap: DecoratedCard[],
  index: number,
  size: number,
  tie: (x: Card, y: Card) => number,
): void {
  let i = index;
  const item = heap[i] as DecoratedCard;
  for (;;) {
    const left = (i << 1) + 1;
    if (left >= size) break;
    const right = left + 1;
    let smallest = left;
    if (
      right < size &&
      compareDecorated(heap[right] as DecoratedCard, heap[left] as DecoratedCard, tie) < 0
    ) {
      smallest = right;
    }
    if (compareDecorated(item, heap[smallest] as DecoratedCard, tie) <= 0) break;
    heap[i] = heap[smallest] as DecoratedCard;
    i = smallest;
  }
  heap[i] = item;
}

function buildNewCardHeap(
  state: CollectionState,
  candidates: readonly Card[],
  seed: string | undefined,
  tie: (a: Card, b: Card) => number,
): DecoratedCard[] {
  const heap: DecoratedCard[] = candidates.map((card) => [
    seed === undefined
      ? (state.notes.get(card.note_id)?.created_order ?? 0)
      : hashString32(`${seed}:${card.id}`),
    card,
  ]);
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) {
    siftDown(heap, i, heap.length, tie);
  }
  return heap;
}

/**
 * Queues new-card candidates in `compareSourceOrder` / `compareSeededRandom(seed)` order without
 * sorting the full deck (optimization review P5): builds a decorated min-heap in O(N) and pops
 * only the cards needed to fill `baseQuota` and any open raise pools (`O(k log N)`). Because every
 * popped card is the exact minimum remaining under the total order, sibling burying and pool
 * spending are bit-for-bit identical to sorting all candidates first.
 */
function takeNewCards(
  ctx: QueueContext,
  state: CollectionState,
  candidates: readonly Card[],
  seed: string | undefined,
  quota: { baseQuota: number; pools: readonly RaisePool[] },
  selection: QueueSelection,
  into: Card[],
): void {
  if (candidates.length === 0 || (quota.baseQuota <= 0 && !hasOpenPool(quota.pools))) return;
  const tie = seed === undefined ? compareSourceOrder(state) : compareSeededRandom(seed);
  const heap = buildNewCardHeap(state, candidates, seed, tie);
  let size = heap.length;
  let baseLeft = quota.baseQuota;
  while (size > 0 && (baseLeft > 0 || hasOpenPool(quota.pools))) {
    const card = (heap[0] as DecoratedCard)[1];
    size -= 1;
    if (size > 0) {
      heap[0] = heap[size] as DecoratedCard;
      siftDown(heap, 0, size, tie);
    }
    if (baseLeft > 0) {
      if (tryQueue(selection, card, into)) baseLeft -= 1;
      continue;
    }
    const pool = findRaisePool(ctx, quota.pools, card);
    if (pool && tryQueue(selection, card, into)) pool.left -= 1;
  }
}

/**
 * What every queue of one build pass shares: computed once, whatever the scope.
 * @internal `queues-by-deck.ts` only (kept out of this module, which ships in the initial chunk).
 */
export interface SharedQueueInputs {
  ctx: QueueContext;
  /** The filter's allowed card ids and `hardest` cap (see {@link resolveAllowedCardIds}). */
  allowed: Set<string> | undefined;
  hardest: number | undefined;
  /**
   * Which notes already had a card reviewed today (sibling burying) and the per-deck new/review
   * quotas consumed today. Global by design: it never depends on the scope. (Raise pools depend
   * only on the log too, but each queue spends its own, so `selectNewCards` opens them.)
   */
  activity: TodayActivity;
}

/** @internal `queues-by-deck.ts` only. */
export function prepareQueueInputs(
  state: CollectionState,
  options: Omit<StudyQueueOptions, 'deckId'>,
): SharedQueueInputs {
  const ctx: QueueContext = {
    state,
    nowMs: options.nowMs,
    tzOffsetMinutes: options.tzOffsetMinutes,
    globalDayStart: options.dayStartHour ?? state.preferences.day_start_hour,
    order: options.order,
    suspended: listSuspendedCardIds(state.fieldHlcs),
  };
  return { ctx, ...resolveAllowedCardIds(state, options), activity: collectTodayActivity(ctx) };
}

/**
 * Builds today's study queue for a deck or the whole collection.
 * Enforces:
 * - Study-day rollover (default 04:00 local time)
 * - Per-deck `new_cards_per_day` & `max_reviews_per_day`, plus custom-study extra new cards today
 *   (each `NewCardLimitRaised` is one pool shared by its decks / categories, spent once)
 * - `new_card_order` (`source` | `random`) and the review order (`preferences.study_order`),
 *   or the session `order` override for both
 * - Sibling burying (§5.1): if one card of a `note_id` was reviewed today (or is queued),
 *   sibling cards of the same note are buried until the next study day.
 * - Suspended cards (`CardSuspended`) are never queued.
 * - Optional Phase 9 `filter`: restricts which cards are eligible. Its `hardest` cap ranks the
 *   cards that are due (after the due check and burying), not the whole selection, and counts
 *   the selection's cards reviewed today, so it caps the day's session at N cards.
 *
 * `shared` is internal (`queues-by-deck.ts`): inputs from {@link prepareQueueInputs} with the
 * same `options`, reused across scopes. (One parameter rather than a second export keeps the
 * initial chunk's export list unchanged.)
 */
export function buildStudyQueue(
  state: CollectionState,
  options: StudyQueueOptions,
  { ctx, allowed: allowedCardIds, hardest, activity } = prepareQueueInputs(state, options),
): StudyQueueResult {
  const { deckId } = options;

  // Group eligible cards into learning, due, new per deck.
  const eligible = collectEligibleCards(ctx, deckId, allowedCardIds, activity.reviewedNoteIdsToday);
  if (hardest !== undefined) {
    keepHardestDue(
      eligible,
      hardest,
      selectionReviewedToday(ctx, activity, deckId, allowedCardIds),
    );
  }
  eligible.learningCards.sort(compareByDue);
  eligible.dueCards.sort(compareByDue);

  // Enforce sibling burying within the queue itself (at most one card per note_id).
  const selection: QueueSelection = {
    queuedNoteIds: new Set(),
    buriedNoteIds: eligible.buriedNoteIds,
  };
  const finalLearning: Card[] = [];
  for (const card of eligible.learningCards) tryQueue(selection, card, finalLearning);
  const finalDue = selectDueCards(state, eligible.dueCards, activity.reviewsTodayByDeck, selection);
  // Daily review limits picked the most overdue cards above; a random order only reshuffles them.
  if (resolveReviewOrder(state, ctx.order) === 'random') {
    const todayIndex = getStudyDayIndex(ctx.nowMs, ctx.tzOffsetMinutes, ctx.globalDayStart);
    finalDue.sort(compareSeededRandom(`review:${todayIndex}`));
  }
  const finalNew = selectNewCards(ctx, eligible.newCardsByDeck, activity, selection);

  const queue = [...finalLearning, ...finalDue, ...finalNew];
  const result: StudyQueueResult = {
    queue,
    counts: {
      new: finalNew.length,
      learning: finalLearning.length,
      due: finalDue.length,
      total: queue.length,
      ...(eligible.learningLater > 0 ? { learningLater: eligible.learningLater } : {}),
    },
    buriedNoteIds: selection.buriedNoteIds,
  };
  if (eligible.nextLearningDueAt !== undefined) {
    result.nextLearningDueAt = eligible.nextLearningDueAt;
  }
  return result;
}
