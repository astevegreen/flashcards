import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/compare.ts';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  applyEventsWithCollector,
  compareReviewRecords,
  createEmptyState,
  createEventFactory,
  getTotalAppliedEventCount,
  type CollectionState,
} from '../src/events/replay.ts';
import {
  deserializeCollectionState,
  serializeCollectionState,
  serializeLocalSnapshot,
  type SerializedCollectionState,
} from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';

/**
 * Hydrating a snapshot and replaying on must give the same state as replaying straight through,
 * whatever the delivery order and wherever the snapshot falls in it (perf plan item 1a: the
 * `ReviewLog` the snapshot round-trips, and the open convergence follow-up with no delivery order
 * through a snapshot mid-stream). Both hydration paths: copied, which must leave the snapshot
 * object as it was, and owned (item 7), which boot and the replay worker take.
 */

const T0 = Date.UTC(2026, 0, 1, 10, 0, 0);
const DECKS = ['deck-a', 'deck-b'] as const;
const NOTE_KEYS = ['n1', 'n2', 'n3'] as const;
const LAYOUT_ID = 'layout:vocab-ko:recognition';

/** App ids (uuids, which a local snapshot packs) and others, as an import makes (which it doesn't). */
const reviewIdOf = (n: number) =>
  n % 4 === 3 ? `rev-${n}` : `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const device = fc.integer({ min: 0, max: 2 });
const dt = fc.integer({ min: 1, max: 200_000 });
const actionArb = fc.oneof(
  fc.record({
    kind: fc.constant('review' as const),
    dev: device,
    note: fc.integer({ min: 0, max: 2 }),
    rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
    typed: fc.option(fc.string({ maxLength: 6 }), { nil: undefined }),
    dt,
  }),
  fc.record({ kind: fc.constant('undo' as const), dev: device, pick: fc.nat(20), dt }),
  fc.record({
    kind: fc.constant('edit' as const),
    dev: device,
    note: fc.integer({ min: 0, max: 2 }),
    value: fc.string({ minLength: 1, maxLength: 8 }),
    dt,
  }),
  fc.record({
    kind: fc.constant('move' as const),
    dev: device,
    note: fc.integer({ min: 0, max: 2 }),
    deck: fc.integer({ min: 0, max: 1 }),
    dt,
  }),
  fc.record({
    kind: fc.constant('deleteDeck' as const),
    dev: device,
    deck: fc.integer({ min: 0, max: 1 }),
    dt,
  }),
  fc.record({
    kind: fc.constant('createDeck' as const),
    dev: device,
    deck: fc.integer({ min: 0, max: 1 }),
    dt,
  }),
);

type Action = typeof actionArb extends fc.Arbitrary<infer A> ? A : never;

function noteIdOf(i: number): string {
  return deriveNoteId(DECKS[0], NOTE_KEYS[i] ?? 'n1');
}

function buildLog(actions: Action[]): FlashEvent[] {
  const factories = [
    createEventFactory('dev-a', 0, createHlcState('dev-a', T0)),
    createEventFactory('dev-b', 0, createHlcState('dev-b', T0 + 300)),
    createEventFactory('dev-c', 0, createHlcState('dev-c', T0 - 200)),
  ] as const;
  const [f0] = factories;
  const deckCreated = (deck: string, at: number) =>
    ({
      deck_id: deck,
      name: deck,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: at,
    }) as const;
  const events: FlashEvent[] = [
    f0.create('DeckCreated', deckCreated(DECKS[0], T0), T0),
    f0.create('DeckCreated', deckCreated(DECKS[1], T0), T0),
  ];
  NOTE_KEYS.forEach((key, i) => {
    events.push(
      f0.create(
        'NoteUpserted',
        {
          note_id: noteIdOf(i),
          deck_id: DECKS[0],
          source_key: key,
          fields: { word: `w${i}`, meaning: `m${i}` },
          created_order: i,
        },
        T0 + i + 1,
      ),
    );
  });
  const reviewIds: string[] = [];
  let clock = T0 + 1000;
  for (const act of actions) {
    clock += act.dt;
    const f = factories[act.dev] ?? f0;
    switch (act.kind) {
      case 'review': {
        const reviewId = reviewIdOf(events.length);
        reviewIds.push(reviewId);
        events.push(
          f.create(
            'ReviewRecorded',
            {
              review_id: reviewId,
              card_id: deriveCardId(noteIdOf(act.note), LAYOUT_ID, 0),
              rating: act.rating,
              reviewed_at: clock,
              tz_offset: 0,
              duration_ms: 1000,
              answer_mode: act.typed === undefined ? 'flip' : 'typed',
              fsrs_params_version: 0,
              resulting_due_at: clock + 60_000,
              ...(act.typed === undefined ? {} : { typed_answer: act.typed }),
            },
            clock,
          ),
        );
        break;
      }
      case 'undo': {
        const reviewId = reviewIds[act.pick % Math.max(reviewIds.length, 1)];
        if (reviewId) events.push(f.create('ReviewUndone', { review_id: reviewId }, clock));
        break;
      }
      case 'edit':
        events.push(
          f.create(
            'NoteUpserted',
            {
              note_id: noteIdOf(act.note),
              deck_id: DECKS[0],
              source_key: NOTE_KEYS[act.note] ?? 'n1',
              fields: { meaning: act.value },
            },
            clock,
          ),
        );
        break;
      case 'move':
        events.push(
          f.create(
            'NoteUpserted',
            {
              note_id: noteIdOf(act.note),
              deck_id: DECKS[act.deck] ?? DECKS[0],
              source_key: NOTE_KEYS[act.note] ?? 'n1',
              fields: {},
            },
            clock,
          ),
        );
        break;
      case 'deleteDeck':
        events.push(f.create('DeckDeleted', { deck_id: DECKS[act.deck] ?? DECKS[0] }, clock));
        break;
      case 'createDeck': {
        const deck = DECKS[act.deck] ?? DECKS[0];
        events.push(f.create('DeckCreated', deckCreated(deck, clock), clock));
        break;
      }
    }
  }
  return events;
}

function shuffled(events: FlashEvent[], seed: number): FlashEvent[] {
  const copy = [...events];
  let x = seed || 1;
  for (let i = copy.length - 1; i > 0; i--) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const j = x % (i + 1);
    [copy[i], copy[j]] = [copy[j] as FlashEvent, copy[i] as FlashEvent];
  }
  return copy;
}

function replayInChunks(
  start: CollectionState,
  events: FlashEvent[],
  chunk: number,
): CollectionState {
  for (let i = 0; i < events.length; i += chunk) applyEvents(start, events.slice(i, i + chunk));
  return start;
}

/** The exact bytes a snapshot of `state` stores. */
function json(state: CollectionState): string {
  return JSON.stringify(serializeCollectionState(state));
}

/** Object keys sorted at every level; arrays keep their order. */
function sortedKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const entries = Object.entries(value as Record<string, unknown>);
  return Object.fromEntries(entries.toSorted(([a], [b]) => compareCodeUnits(a, b)));
}

/**
 * The snapshot with object keys sorted, as Check compares states (`check/database.ts`
 * `canonical`). Key order is not state: a note's `fields` keep the order their keys were first
 * written in, which follows how events were batched into `applyEvents` calls (a batch applies in
 * HLC order, batches in delivery order), so a replay cut at a snapshot can list them differently.
 * `totalEvents` and `seenEvents` are compared too: a snapshot keeps the ids its watermarks don't
 * cover, so an event redelivered after it is skipped, not counted a second time.
 */
function canonicalJson(state: CollectionState): string {
  const s = serializeCollectionState(state);
  // A card's review list is in arrival order, which batching changes too; replay and Check read
  // it in `compareReviewRecords` order.
  const reviewsByCard = Object.fromEntries(
    Object.entries(s.reviewsByCard).map(([id, list]) => [id, list.toSorted(compareReviewRecords)]),
  );
  return JSON.stringify({ ...s, reviewsByCard }, sortedKeys);
}

/** `events` with `count` of them delivered a second time at `at` (0..1) of the way in. */
function withDuplicatesAt(events: FlashEvent[], seed: number, at: number, count: number) {
  const dupes = shuffled(events, seed).slice(0, count);
  const cut = Math.floor(at * events.length);
  return [...events.slice(0, cut), ...dupes, ...events.slice(cut)];
}

/**
 * Replays each delivery order of `actions` through a snapshot taken `cutAt` of the way in, plain
 * and with its reviews packed (what a device stores), on both hydration paths: copied, which must
 * leave the snapshot object as it was, and owned (boot's path).
 */
function expectRoundTrip(actions: Action[], seed: number, cutAt: number, chunk: number): void {
  const log = buildLog(actions);
  // In order, shuffled, shuffled with a few duplicates redelivered at the end, and shuffled with
  // duplicates redelivered mid-stream (on either side of the snapshot, depending on `cutAt`).
  const orders = [
    log,
    shuffled(log, seed),
    [...shuffled(log, seed + 1), ...shuffled(log, seed + 2).slice(0, 4)],
    withDuplicatesAt(shuffled(log, seed + 3), seed + 4, 1 - cutAt, 4),
  ];
  const reference = converged(replayInChunks(createEmptyState(), log, log.length));
  for (const order of orders) {
    const cut = Math.floor(cutAt * order.length);
    const direct = replayInChunks(createEmptyState(), order, chunk);

    const before = replayInChunks(createEmptyState(), order.slice(0, cut), chunk);
    const stored = json(before);
    const packed = serializeLocalSnapshot(before);
    const cases = [false, true].flatMap((owned) => [
      { owned, read: JSON.parse(stored) as SerializedCollectionState },
      { owned, read: structuredClone(packed) },
    ]);
    for (const { owned, read } of cases) {
      const hydrated = deserializeCollectionState(read, { owned });
      // A snapshot re-serializes byte for byte.
      expect(json(hydrated)).toBe(stored);
      const after = replayInChunks(hydrated, order.slice(cut), chunk);

      expect(canonicalJson(after)).toBe(canonicalJson(direct));
      expect(converged(after)).toEqual(reference);
      if (!owned) expect(read).toEqual('packedReviews' in read ? packed : JSON.parse(stored));
    }
  }
}

/** What every delivery order must agree on: notes, decks, cards and the review log. */
function converged(state: CollectionState) {
  const s = serializeCollectionState(state);
  return {
    decks: s.decks.map((d) => [d.id, d.name]),
    deletedDecks: s.deletedDecks?.map((d) => d.id) ?? [],
    notes: s.notes.map((n) => [n.id, n.deck_id, n.fields]),
    cards: s.cards.map((c) => [c.id, c.deck_id, c.schedule, c.last_reviewed_at]),
    reviews: Object.entries(s.reviewsByCard).map(([cardId, list]) => [
      cardId,
      [...list].sort((a, b) => compareCodeUnits(a.review_id, b.review_id)),
    ]),
    undone: s.undoneReviewIds,
  };
}

describe('an event a snapshot holds, delivered again after it', () => {
  const actions: Action[] = [
    { kind: 'review', dev: 1, note: 0, rating: 3, typed: undefined, dt: 1 },
    { kind: 'edit', dev: 2, note: 1, value: 'x', dt: 1 },
    { kind: 'review', dev: 0, note: 2, rating: 1, typed: undefined, dt: 1 },
  ];

  it('is skipped, not counted twice, past the watermarks', () => {
    const log = buildLog(actions);
    const before = applyEvents(createEmptyState(), log);
    expect(getTotalAppliedEventCount(before)).toBe(log.length);
    // Only dev-a's first two events are under a watermark; the rest are past it.
    const stored = JSON.stringify(serializeCollectionState(before, { 'dev-a': 2 }));
    for (const owned of [false, true]) {
      const hydrated = deserializeCollectionState(JSON.parse(stored) as SerializedCollectionState, {
        owned,
      });
      expect(getTotalAppliedEventCount(hydrated)).toBe(log.length);
      const result = applyEventsWithCollector(hydrated, [...log].reverse());
      expect(result.appliedCount).toBe(0);
      expect(getTotalAppliedEventCount(hydrated)).toBe(log.length);
      expect(JSON.stringify(serializeCollectionState(hydrated))).toBe(stored);
    }
  });

  it('lists only the events the watermarks leave out', () => {
    const log = buildLog(actions);
    const state = applyEvents(createEmptyState(), log);
    const all = serializeCollectionState(state);
    expect(all.seenEvents?.map(([id]) => id)).toEqual(log.map((e) => e.id).sort(compareCodeUnits));
    const watermarks = Object.fromEntries(
      ['dev-a', 'dev-b', 'dev-c'].map((d) => [
        d,
        Math.max(0, ...log.filter((e) => e.device === d).map((e) => e.seq)),
      ]),
    );
    expect(serializeCollectionState(state, watermarks).seenEvents).toBeUndefined();
  });

  it('reaches the main thread through a Worker patch', () => {
    const log = buildLog(actions);
    const cut = 3;
    const main = applyEvents(createEmptyState(), log.slice(0, cut));
    const worker = deserializeCollectionState(serializeCollectionState(main));
    mergeStatePatch(main, computeStatePatch(worker, log.slice(cut)));
    const hydrated = deserializeCollectionState(serializeCollectionState(main));
    expect(applyEventsWithCollector(hydrated, log).appliedCount).toBe(0);
    expect(getTotalAppliedEventCount(hydrated)).toBe(log.length);
  });
});

describe('snapshot round trip mid-stream (fast-check)', () => {
  it('serialize → deserialize → replay on equals replaying straight through, in any delivery order', async () => {
    await fc.assert(
      fc.property(
        fc.array(actionArb, { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 1, max: 5 }),
        (actions, seed, cutAt, chunk) => {
          expectRoundTrip(actions, seed, cutAt, chunk);
          expect.hasAssertions();
        },
      ),
      { numRuns: 80 },
    );
    // CPU-bound: 1.5 s alone, 12 s beside the pre-push hook's type checks and lint.
  }, 30_000);

  // CI run 48322998398 (seed -636926771): a note's field edit delivered before its creation, both
  // after a deck delete. Straight replay batched them together (HLC order: word, meaning); the
  // snapshot path applied the creation alone after (meaning, word). Same values, other key order.
  it('allows a different field key order when the snapshot splits a batch', () => {
    const actions: Action[] = [
      { kind: 'edit', dev: 0, note: 1, value: ' ', dt: 1 },
      { kind: 'move', dev: 0, note: 0, deck: 0, dt: 1 },
      { kind: 'deleteDeck', dev: 0, deck: 0, dt: 1 },
      { kind: 'createDeck', dev: 0, deck: 0, dt: 1 },
    ];
    expect(() => expectRoundTrip(actions, 657011, 0.8888888888888888, 3)).not.toThrow();
  });

  // Found locally at 5000 runs (seed -1818618273): two reviews of one card, split by the snapshot,
  // land in the card's list in the other order. Replay and Check read the list sorted.
  it('allows a different review arrival order when the snapshot splits a batch', () => {
    const actions: Action[] = [
      { kind: 'review', dev: 0, note: 0, rating: 1, typed: undefined, dt: 1 },
      { kind: 'review', dev: 0, note: 0, rating: 1, typed: undefined, dt: 1 },
      { kind: 'createDeck', dev: 0, deck: 0, dt: 1 },
    ];
    expect(() => expectRoundTrip(actions, 872848, 0.25, 4)).not.toThrow();
  });

  // CI on #282 (seed -1721412918): a field edit split from its note's creation by the snapshot,
  // the same key-order effect as above with no deck delete.
  it('allows a different field key order when an edit is split from its note', () => {
    const actions: Action[] = [
      { kind: 'edit', dev: 0, note: 0, value: ' ', dt: 1 },
      { kind: 'createDeck', dev: 0, deck: 0, dt: 1 },
      { kind: 'createDeck', dev: 0, deck: 0, dt: 1 },
    ];
    expect(() => expectRoundTrip(actions, 1, 0.16666666666666666, 3)).not.toThrow();
  });
});
