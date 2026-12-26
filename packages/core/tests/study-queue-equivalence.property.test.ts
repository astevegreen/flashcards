import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  type CollectionState,
  type EventFactory,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { compareCodeUnits } from '../src/compare.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating, StudyOrder } from '../src/model/types.ts';
import type { CardFilter } from '../src/study/filter.ts';
import { normalizeCardFilter } from '../src/study/filter-normalize.ts';
import {
  buildStudyQueue,
  type StudyQueueOptions,
  type StudyQueueResult,
} from '../src/study/queue.ts';
import { buildStudyQueuesByDeck } from '../src/study/queues-by-deck.ts';
import { buildStudyQueueOracle } from './helpers/study-queue-oracle.ts';

/**
 * P2 queue work: the optimized `buildStudyQueue` (cached suspended set, decorated sorts, deck-scoped
 * walk) and `buildStudyQueuesByDeck` must give exactly the queue the old algorithm gave (kept as
 * the oracle in `helpers/study-queue-oracle.ts`) for random collections, filters, suspensions,
 * sibling burying, daily limits, extra-new-card raises and session orders.
 */

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1, 10);
const DECKS = ['deck-a', 'deck-b', 'deck-c'];
const REC = 'layout:vocab-ko:recognition';
const PROD = 'layout:vocab-ko:production';
const TAGS = ['hanja', 'verb', 'food'];

const deckArb = fc.record({
  // Low limits, so raise pools get spent and shared between decks.
  newPerDay: fc.integer({ min: 0, max: 3 }),
  reviewsPerDay: fc.integer({ min: 0, max: 10 }),
  newOrder: fc.constantFrom('source' as const, 'random' as const),
  dayStart: fc.option(fc.integer({ min: -1, max: 23 }), { nil: undefined }),
  notes: fc.integer({ min: 1, max: 10 }),
});

/** One step of history after the notes exist; each picks its card / note by index. */
const opArb = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('review' as const),
      card: fc.nat(),
      rating: fc.integer({ min: 1, max: 4 }),
      // Days 12 and 13 are "today" for the options' clock (sibling burying, learning steps).
      day: fc.oneof(fc.integer({ min: 0, max: 11 }), fc.constantFrom(12, 13)),
      minute: fc.integer({ min: 0, max: 1439 }),
    }),
  },
  {
    // Plain reviews rarely leave a review card due today; this makes due reviews (and the daily
    // review limit) common.
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('graduate' as const),
      card: fc.nat(),
      day: fc.integer({ min: 0, max: 11 }),
      minute: fc.integer({ min: 0, max: 1400 }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('undo' as const), review: fc.nat() }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('suspend' as const), card: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('unsuspend' as const), card: fc.nat() }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('archiveNote' as const), note: fc.nat() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('archiveDeck' as const), deck: fc.nat() }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('raise' as const),
      decks: fc.subarray(DECKS),
      extra: fc.integer({ min: 1, max: 5 }),
      tag: fc.option(fc.constantFrom(...TAGS), { nil: undefined }),
    }),
  },
);

type Op = typeof opArb extends fc.Arbitrary<infer T> ? T : never;
type DeckSpec = typeof deckArb extends fc.Arbitrary<infer T> ? T : never;

interface Scenario {
  decks: DeckSpec[];
  noteOrderSeed: number;
  ops: Op[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  decks: fc.array(deckArb, { minLength: 1, maxLength: DECKS.length }),
  noteOrderSeed: fc.nat(),
  // `size: 'max'`: fast-check's default size keeps arrays near 10 items, too few to reach the
  // daily limits, raise pools and suspensions of cards already in a queue.
  ops: fc.array(opArb, { minLength: 5, maxLength: 80, size: 'max' }),
});

const NOW_ARB = fc.integer({ min: 0, max: 47 }).map((h) => T0 + 12 * DAY + h * 3_600_000);

const FILTERS: Array<CardFilter | undefined> = [
  undefined,
  normalizeCardFilter({}),
  normalizeCardFilter({ categories: { mode: 'any', tags: ['hanja'] } }),
  normalizeCardFilter({ deckIds: ['deck-b'] }),
  normalizeCardFilter({ states: ['new', 'learning'] }),
  normalizeCardFilter({ performance: { hardest: 3 } }),
  normalizeCardFilter({ deckIds: ['deck-a', 'deck-c'], performance: { minAgainCount: 1 } }),
];

const optionsArb: fc.Arbitrary<Omit<StudyQueueOptions, 'deckId'>> = fc
  .record({
    nowMs: NOW_ARB,
    tzOffsetMinutes: fc.constantFrom(0, 540, -300),
    dayStartHour: fc.option(fc.integer({ min: 0, max: 23 }), { nil: undefined }),
    filter: fc.constantFrom(...FILTERS),
    order: fc.constantFrom<StudyOrder | undefined>(undefined, 'deck', 'random'),
  })
  .map(({ nowMs, tzOffsetMinutes, dayStartHour, filter, order }) => ({
    nowMs,
    tzOffsetMinutes,
    ...(dayStartHour !== undefined ? { dayStartHour } : {}),
    ...(filter !== undefined ? { filter } : {}),
    ...(order !== undefined ? { order } : {}),
  }));

function seededShuffle<T>(arr: readonly T[], seed: number): T[] {
  const copy = [...arr];
  let x = seed || 1;
  for (let i = copy.length - 1; i > 0; i--) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const j = x % (i + 1);
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/** What the scenario's history steps refer to, plus the log being written. */
interface LogBuilder {
  factory: EventFactory;
  events: FlashEvent[];
  notes: Array<{ noteId: string; deckId: string; i: number }>;
  cards: string[];
  reviewIds: string[];
  deckCount: number;
}

function pick<T>(list: readonly T[], index: number): T | undefined {
  return list.length > 0 ? list[index % list.length] : undefined;
}

function pushDeck(log: LogBuilder, deckId: string, d: DeckSpec): void {
  log.events.push(
    log.factory.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: deckId,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    log.factory.create(
      'DeckSettingsChanged',
      {
        deck_id: deckId,
        settings: {
          new_cards_per_day: d.newPerDay,
          max_reviews_per_day: d.reviewsPerDay,
          new_card_order: d.newOrder,
          ...(d.dayStart !== undefined ? { day_start_hour: d.dayStart } : {}),
          // Both layouts, so notes have sibling cards to bury.
          enabled_layout_ids: [REC, PROD],
        },
      },
      T0,
    ),
  );
  for (let i = 0; i < d.notes; i++) {
    log.notes.push({ noteId: deriveNoteId(deckId, `n${i}`), deckId, i });
  }
}

function pushReview(log: LogBuilder, op: Extract<Op, { kind: 'review' }>, reviewId: string): void {
  const card = pick(log.cards, op.card);
  if (card === undefined) return;
  const reviewedAt = T0 + op.day * DAY + op.minute * 60_000;
  log.reviewIds.push(reviewId);
  log.events.push(
    log.factory.create(
      'ReviewRecorded',
      {
        review_id: reviewId,
        card_id: card,
        rating: op.rating as ReviewRating,
        reviewed_at: reviewedAt,
        tz_offset: 0,
        duration_ms: 1000,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: reviewedAt + DAY,
      },
      reviewedAt,
    ),
  );
}

function pushRaise(log: LogBuilder, op: Extract<Op, { kind: 'raise' }>, seq: number, at: number) {
  log.events.push(
    log.factory.create(
      'NewCardLimitRaised',
      {
        raise_id: `raise-${seq}`,
        deck_ids: op.decks,
        extra: op.extra,
        raised_at: T0 + 12 * DAY + 3_600_000,
        tz_offset: 0,
        ...(op.tag !== undefined ? { categories: { mode: 'any', tags: [op.tag] } } : {}),
      },
      at,
    ),
  );
}

function pushOp(log: LogBuilder, op: Op, seq: number): void {
  const at = T0 + seq * 1000;
  const { factory, events } = log;
  if (op.kind === 'review') return pushReview(log, op, `review-${seq}`);
  if (op.kind === 'graduate') {
    // Good, then Good after the learning step: a review card due a few days later.
    const first = { ...op, kind: 'review' as const, rating: 3 };
    pushReview(log, first, `review-${seq}`);
    return pushReview(log, { ...first, minute: op.minute + 15 }, `review-${seq}b`);
  }
  if (op.kind === 'raise') return pushRaise(log, op, seq, at);
  if (op.kind === 'suspend' || op.kind === 'unsuspend') {
    const card = pick(log.cards, op.card);
    const type = op.kind === 'suspend' ? 'CardSuspended' : 'CardUnsuspended';
    if (card !== undefined) events.push(factory.create(type, { card_id: card }, at));
    return;
  }
  if (op.kind === 'undo') {
    const reviewId = pick(log.reviewIds, op.review);
    if (reviewId !== undefined)
      events.push(factory.create('ReviewUndone', { review_id: reviewId }, at));
    return;
  }
  if (op.kind === 'archiveNote') {
    const note = pick(log.notes, op.note);
    if (note) events.push(factory.create('NoteArchived', { note_id: note.noteId }, at));
    return;
  }
  const deckId = DECKS[op.deck % log.deckCount] as string;
  events.push(factory.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, at));
}

/** The scenario's event log, in delivery order. */
function scenarioEvents(s: Scenario): FlashEvent[] {
  const log: LogBuilder = {
    factory: createEventFactory('dev-a', 0, createHlcState('dev-a', T0 - DAY)),
    events: [],
    notes: [],
    cards: [],
    reviewIds: [],
    deckCount: s.decks.length,
  };
  s.decks.forEach((d, di) => pushDeck(log, DECKS[di] as string, d));
  // Shuffled creation, so `created_order` differs from the deck/source-key order.
  for (const n of seededShuffle(log.notes, s.noteOrderSeed)) {
    log.events.push(
      log.factory.create(
        'NoteUpserted',
        {
          note_id: n.noteId,
          deck_id: n.deckId,
          source_key: `n${n.i}`,
          fields: { word: `단어${n.i}`, meaning: `m${n.i}` },
          tags: [TAGS[n.i % TAGS.length] as string],
        },
        T0,
      ),
    );
  }
  log.cards = log.notes.flatMap((n) => [
    deriveCardId(n.noteId, REC, 0),
    deriveCardId(n.noteId, PROD, 0),
  ]);
  s.ops.forEach((op, i) => pushOp(log, op, i + 1));
  return log.events;
}

function observe(r: StudyQueueResult) {
  return {
    queue: r.queue.map((c) => c.id),
    counts: r.counts,
    buried: [...r.buriedNoteIds].sort(compareCodeUnits),
    nextLearningDueAt: r.nextLearningDueAt,
  };
}

const SCOPES = [undefined, ...DECKS, 'deck-missing'];

function expectSameQueues(state: CollectionState, options: Omit<StudyQueueOptions, 'deckId'>) {
  for (const deckId of SCOPES) {
    const opts = { ...options, ...(deckId !== undefined ? { deckId } : {}) };
    expect(observe(buildStudyQueue(state, opts))).toEqual(
      observe(buildStudyQueueOracle(state, opts)),
    );
  }
  const deckIds = SCOPES.filter((d): d is string => d !== undefined);
  const byDeck = buildStudyQueuesByDeck(state, deckIds, options);
  expect([...byDeck.keys()]).toEqual(deckIds);
  for (const deckId of deckIds) {
    const got = byDeck.get(deckId);
    expect(got && observe(got)).toEqual(
      observe(buildStudyQueueOracle(state, { ...options, deckId })),
    );
  }
}

describe('study queue equals the pre-P2 algorithm', () => {
  it('for random collections, filters, suspensions, burying, limits and orders', async () => {
    await fc.assert(
      fc.property(scenarioArb, optionsArb, (scenario, options) => {
        const state = applyEvents(createEmptyState(), scenarioEvents(scenario));
        expectSameQueues(state, options);
      }),
      { numRuns: 150 },
    );
  });

  it('stays equal while events land between builds (suspended-set cache in step)', async () => {
    await fc.assert(
      fc.property(
        scenarioArb,
        optionsArb,
        fc.integer({ min: 1, max: 8 }),
        (scenario, options, chunk) => {
          const events = scenarioEvents(scenario);
          const state = createEmptyState();
          // Build after every chunk on the same, in-place-mutated state, so each later suspend /
          // unsuspend lands on a map whose suspended candidates were already cached.
          for (let i = 0; i < events.length; i += chunk) {
            applyEvents(state, events.slice(i, i + chunk));
            expectSameQueues(state, options);
          }
          // And after a snapshot round trip (a fresh map, indexed lazily).
          const hydrated = deserializeCollectionState(serializeCollectionState(state, {}));
          expectSameQueues(hydrated, options);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('buildStudyQueuesByDeck and the suspended-set cache, worked cases', () => {
  const deck: DeckSpec = {
    newPerDay: 1,
    reviewsPerDay: 10,
    newOrder: 'source',
    dayStart: undefined,
    notes: 6,
  };
  const options = { nowMs: T0 + 12 * DAY + 2 * 3_600_000, tzOffsetMinutes: 0 };

  it('gives every deck the whole of a raise shared by several decks, as per-deck builds do', () => {
    const scenario: Scenario = {
      decks: [deck, deck],
      noteOrderSeed: 7,
      ops: [{ kind: 'raise', decks: ['deck-a', 'deck-b'], extra: 3, tag: undefined }],
    };
    const state = applyEvents(createEmptyState(), scenarioEvents(scenario));
    const byDeck = buildStudyQueuesByDeck(state, ['deck-a', 'deck-b'], options);
    for (const deckId of ['deck-a', 'deck-b']) {
      const alone = buildStudyQueueOracle(state, { ...options, deckId });
      // 1 a day plus the raise's 3: deck-b's queue must not see what deck-a's spent.
      expect(alone.counts.new).toBe(4);
      expect(observe(byDeck.get(deckId) as StudyQueueResult)).toEqual(observe(alone));
    }
  });

  it('drops a card suspended after its queue was built (cache already filled)', () => {
    const scenario: Scenario = { decks: [deck], noteOrderSeed: 3, ops: [] };
    const state = applyEvents(createEmptyState(), scenarioEvents(scenario));
    const before = buildStudyQueue(state, options);
    const target = before.queue[0]?.id as string;
    expect(target).toBeDefined();
    const factory = createEventFactory('dev-b', 0, createHlcState('dev-b', T0 + 20 * DAY));
    applyEvents(state, [factory.create('CardSuspended', { card_id: target }, T0 + 12 * DAY)]);
    expect(buildStudyQueue(state, options).queue.map((c) => c.id)).not.toContain(target);
    applyEvents(state, [factory.create('CardUnsuspended', { card_id: target }, T0 + 12 * DAY)]);
    expect(buildStudyQueue(state, options).queue.map((c) => c.id)).toContain(target);
  });
});
