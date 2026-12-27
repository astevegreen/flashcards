/**
 * A naive reference study queue for `study-queue-equivalence.property.test.ts`, written from the
 * rules in `buildStudyQueue`'s doc comment rather than from its code: every card and every review
 * is walked, suspension is read per card from its registers, and each list is sorted with one
 * plain comparator. Slow on purpose; keep it obvious rather than fast.
 */
import { isReviewActive, type CollectionState } from '../../src/events/replay.ts';
import { isCardSuspendedIn } from '../../src/events/suspension.ts';
import { getNextStudyDayRolloverMs, getStudyDayIndex } from '../../src/fsrs/scheduler.ts';
import type { Card } from '../../src/model/types.ts';
import {
  compareSeededRandom,
  compareSourceOrder,
  resolveReviewOrder,
  studyOrderToNewCardOrder,
} from '../../src/study/card-order.ts';
import {
  filterCardIds,
  isCardFilterEmpty,
  keepHardestDueToday,
  splitHardestCriterion,
} from '../../src/study/filter.ts';
import {
  isCardInRaiseScope,
  isRaiseOnDay,
  listNewCardRaises,
  type NewCardRaise,
} from '../../src/study/new-card-raises.ts';
import {
  resolveDayStartHour,
  type StudyQueueOptions,
  type StudyQueueResult,
} from '../../src/study/queue.ts';
import { compareCodeUnits } from '../../src/compare.ts';

/** The clock and collection one oracle run reads. */
interface World {
  state: CollectionState;
  options: StudyQueueOptions;
  dayOf(ms: number, deckId: string): number;
  isToday(ms: number, deckId: string): boolean;
  endOfToday(deckId: string): number;
}

/** What today's active reviews already used up. */
interface Today {
  notes: Set<string>;
  cards: Set<string>;
  reviewsByDeck: Map<string, number>;
  startedByDeck: Map<string, number>;
  /** New cards first reviewed today, with that first review's time. */
  started: Array<[number, Card]>;
}

/** Cards in scope, split by phase before limits apply. */
interface Pile {
  learning: Card[];
  reviews: Card[];
  fresh: Card[];
  buried: Set<string>;
  /** Learning cards that come back later today. */
  later: number;
  nextLearningDueAt?: number;
}

/** One custom-study raise and how many extra new cards it still has today. */
interface Pool {
  raise: NewCardRaise;
  left: number;
}

const bump = (map: Map<string, number>, key: string, by = 1) =>
  map.set(key, (map.get(key) ?? 0) + by);

const byDue = (a: Card, b: Card) => a.schedule.due - b.schedule.due || compareCodeUnits(a.id, b.id);

function makeWorld(state: CollectionState, options: StudyQueueOptions): World {
  const globalStart = options.dayStartHour ?? state.preferences.day_start_hour;
  const startOf = (deckId: string) =>
    resolveDayStartHour(state.decks.get(deckId)?.settings.day_start_hour, globalStart);
  const dayOf = (ms: number, deckId: string) =>
    getStudyDayIndex(ms, options.tzOffsetMinutes, startOf(deckId));
  return {
    state,
    options,
    dayOf,
    isToday: (ms, deckId) => dayOf(ms, deckId) === dayOf(options.nowMs, deckId),
    endOfToday: (deckId) =>
      getNextStudyDayRolloverMs(options.nowMs, options.tzOffsetMinutes, startOf(deckId)),
  };
}

/** The filter's allowed ids (undefined: all) and its separate "hardest N" cap. */
function readFilter(world: World): { allowed?: Set<string>; hardest?: number } {
  const { filter, nowMs, tzOffsetMinutes, dayStartHour } = world.options;
  if (!filter || isCardFilterEmpty(filter)) return {};
  const { base, hardest } = splitHardestCriterion(filter);
  if (isCardFilterEmpty(base)) return hardest === undefined ? {} : { hardest };
  const allowed = filterCardIds(world.state, base, {
    nowMs,
    tzOffsetMinutes,
    ...(dayStartHour === undefined ? {} : { dayStartHour }),
    excludeSuspended: true,
  });
  return hardest === undefined ? { allowed } : { allowed, hardest };
}

/** Today's active reviews, card by card, for cards in live decks. */
function readToday(world: World): Today {
  const { state } = world;
  const today: Today = {
    notes: new Set(),
    cards: new Set(),
    reviewsByDeck: new Map(),
    startedByDeck: new Map(),
    started: [],
  };
  for (const card of state.cards.values()) {
    if (state.decks.get(card.deck_id)?.archived !== false) continue;
    const times = (state.reviewsByCard.get(card.id) ?? [])
      .filter((r) => isReviewActive(state, r, card.deck_id))
      .map((r) => r.reviewed_at);
    const count = times.filter((t) => world.isToday(t, card.deck_id)).length;
    if (count === 0) continue;
    today.notes.add(card.note_id);
    today.cards.add(card.id);
    bump(today.reviewsByDeck, card.deck_id, count);
    const first = Math.min(...times);
    if (world.isToday(first, card.deck_id)) {
      bump(today.startedByDeck, card.deck_id);
      today.started.push([first, card]);
    }
  }
  return today;
}

function isEligible(world: World, allowed: Set<string> | undefined, card: Card): boolean {
  const { state, options } = world;
  if (options.deckId !== undefined && card.deck_id !== options.deckId) return false;
  if (allowed !== undefined && !allowed.has(card.id)) return false;
  if (card.empty === true || isCardSuspendedIn(state.fieldHlcs, card.id)) return false;
  return (
    state.decks.get(card.deck_id)?.archived === false &&
    state.notes.get(card.note_id)?.archived === false
  );
}

/**
 * Learning cards due now, reviews due today, and new cards; siblings of a note studied today are
 * buried (a learning card is not buried by its own review today).
 */
function sortIntoPiles(world: World, cards: readonly Card[], today: Today): Pile {
  const pile: Pile = { learning: [], reviews: [], fresh: [], buried: new Set(), later: 0 };
  for (const card of cards) {
    const { state: phase, due } = card.schedule;
    const inLearning = phase === 1 || phase === 3;
    const ownReview =
      inLearning &&
      card.last_reviewed_at !== undefined &&
      world.isToday(card.last_reviewed_at, card.deck_id);
    if (today.notes.has(card.note_id) && !ownReview) pile.buried.add(card.note_id);
    else if (phase === 0) pile.fresh.push(card);
    else if (inLearning && due <= world.options.nowMs) pile.learning.push(card);
    else if (due >= world.endOfToday(card.deck_id)) continue;
    else if (!inLearning) pile.reviews.push(card);
    else {
      pile.later += 1;
      pile.nextLearningDueAt = Math.min(pile.nextLearningDueAt ?? Infinity, due);
    }
  }
  return pile;
}

/** Custom-study raises near today, less what new cards past their deck's limit already took. */
function openPools(world: World, today: Today): Pool[] {
  const { state, options } = world;
  const pools = listNewCardRaises(state)
    .filter((r) => Math.abs(r.raisedAt - options.nowMs) <= 3 * 86_400_000)
    .map((raise) => ({ raise, left: raise.extra }));
  const seen = new Map<string, number>();
  const started = [...today.started].sort(
    ([a, x], [b, y]) => a - b || compareCodeUnits(x.id, y.id),
  );
  for (const [, card] of started) {
    bump(seen, card.deck_id);
    const limit = state.decks.get(card.deck_id)?.settings.new_cards_per_day ?? 0;
    const pool = (seen.get(card.deck_id) ?? 0) > limit && poolFor(world, pools, card);
    if (pool) pool.left -= 1;
  }
  return pools;
}

function poolFor(world: World, pools: Pool[], card: Card): Pool | undefined {
  const start = resolveDayStartHour(
    world.state.decks.get(card.deck_id)?.settings.day_start_hour,
    world.options.dayStartHour ?? world.state.preferences.day_start_hour,
  );
  const day = world.dayOf(world.options.nowMs, card.deck_id);
  return pools.find(
    (p) =>
      p.left > 0 &&
      isRaiseOnDay(p.raise, day, world.options.tzOffsetMinutes, start) &&
      isCardInRaiseScope(world.state, p.raise, card),
  );
}

export function buildStudyQueueOracle(
  state: CollectionState,
  options: StudyQueueOptions,
): StudyQueueResult {
  const world = makeWorld(state, options);
  const { allowed, hardest } = readFilter(world);
  const today = readToday(world);
  const inScope = (card: Card) => isEligible(world, allowed, card);
  const pile = sortIntoPiles(world, [...state.cards.values()].filter(inScope), today);

  if (hardest !== undefined) {
    const reviewedInScope = new Set(
      [...state.cards.values()].filter((c) => today.cards.has(c.id) && inScope(c)).map((c) => c.id),
    );
    const kept = keepHardestDueToday([...pile.learning, ...pile.reviews], hardest, reviewedInScope);
    pile.learning = pile.learning.filter((c) => kept.has(c.id));
    pile.reviews = pile.reviews.filter((c) => kept.has(c.id));
    pile.fresh = [];
  }

  // At most one card per note in the queue; a sibling that loses its slot is buried.
  const queuedNotes = new Set<string>();
  const take = (card: Card, into: Card[]): boolean => {
    if (queuedNotes.has(card.note_id)) {
      pile.buried.add(card.note_id);
      return false;
    }
    queuedNotes.add(card.note_id);
    into.push(card);
    return true;
  };

  const taker: Taker = { take, queuedNotes };
  const learning: Card[] = [];
  for (const card of pile.learning.toSorted(byDue)) take(card, learning);
  const due = takeReviews(world, pile.reviews.toSorted(byDue), today, taker);
  const fresh = takeNew(world, pile.fresh, today, taker);

  const queue = [...learning, ...due, ...fresh];
  return {
    queue,
    counts: {
      new: fresh.length,
      learning: learning.length,
      due: due.length,
      total: queue.length,
      ...(pile.later === 0 ? {} : { learningLater: pile.later }),
    },
    buriedNoteIds: pile.buried,
    ...(pile.nextLearningDueAt === undefined ? {} : { nextLearningDueAt: pile.nextLearningDueAt }),
  };
}

/** Queues a card unless a sibling is already queued (then its note is buried). */
interface Taker {
  take(card: Card, into: Card[]): boolean;
  queuedNotes: ReadonlySet<string>;
}

/** Reviews by due within each deck's daily maximum, then reshuffled for a random order. */
function takeReviews(
  world: World,
  sorted: readonly Card[],
  today: Today,
  { take, queuedNotes }: Taker,
): Card[] {
  const { state, options } = world;
  const out: Card[] = [];
  const queued = new Map<string, number>();
  for (const card of sorted) {
    const used = (today.reviewsByDeck.get(card.deck_id) ?? 0) + (queued.get(card.deck_id) ?? 0);
    const full = used >= (state.decks.get(card.deck_id)?.settings.max_reviews_per_day ?? 0);
    // A sibling already queued buries the card (in `take`) whether or not the deck is full.
    if (full && !queuedNotes.has(card.note_id)) continue;
    if (take(card, out)) bump(queued, card.deck_id);
  }
  if (resolveReviewOrder(state, options.order) === 'random') {
    const start = options.dayStartHour ?? state.preferences.day_start_hour;
    const day = getStudyDayIndex(options.nowMs, options.tzOffsetMinutes, start);
    out.sort(compareSeededRandom(`review:${day}`));
  }
  return out;
}

/** New cards deck by deck (ids in code-unit order): the deck's own quota first, then pools. */
function takeNew(world: World, fresh: readonly Card[], today: Today, { take }: Taker): Card[] {
  const { state, options } = world;
  const pools = openPools(world, today);
  const out: Card[] = [];
  const deckIds = [...new Set(fresh.map((c) => c.deck_id))].sort(compareCodeUnits);
  for (const deckId of deckIds) {
    const settings = state.decks.get(deckId)?.settings;
    if (!settings) continue;
    let quota = Math.max(0, settings.new_cards_per_day - (today.startedByDeck.get(deckId) ?? 0));
    const order = options.order ? studyOrderToNewCardOrder(options.order) : settings.new_card_order;
    const compare =
      order === 'random'
        ? compareSeededRandom(String(world.dayOf(options.nowMs, deckId)))
        : compareSourceOrder(state);
    const candidates = fresh.filter((c) => c.deck_id === deckId).toSorted(compare);
    for (const card of candidates) {
      if (quota === 0 && !pools.some((p) => p.left > 0)) break;
      quota = takeOneNew(world, pools, quota, card, () => take(card, out));
    }
  }
  return out;
}

/** Queues one new card from the deck's quota, else from a pool that fits it; the quota left. */
function takeOneNew(
  world: World,
  pools: Pool[],
  quota: number,
  card: Card,
  take: () => boolean,
): number {
  if (quota > 0) return take() ? quota - 1 : quota;
  const pool = poolFor(world, pools, card);
  if (pool && take()) pool.left -= 1;
  return quota;
}
