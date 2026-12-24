import fc from 'fast-check';
import { FSRSVersion } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  replaySingleCard,
  type CollectionState,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeLocalSnapshot } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { SCHEDULE_VERSION } from '../src/fsrs/scheduler.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';

/**
 * A batch that only adds reviews to a card continues its schedule instead of replaying its whole
 * history. Whatever else the log holds (undos, params and retention changes, deck deletes, note
 * moves), and in any delivery order, every card must equal its full replay after every batch.
 */

const T0 = Date.UTC(2026, 0, 1, 10);
const HOUR = 3_600_000;
const DECKS = ['deck-a', 'deck-b'] as const;
const NOTES = [0, 1] as const;
const noteId = (i: number) => deriveNoteId(DECKS[0], `n${i}`);
const cardId = (i: number) => deriveCardId(noteId(i), 'layout:vocab-ko:recognition', 0);

const dev = fc.integer({ min: 0, max: 1 });
const note = fc.integer({ min: 0, max: 1 });
const deck = fc.integer({ min: 0, max: 1 });
const reviewArb = fc.record({
  kind: fc.constant('review' as const),
  dev,
  note,
  rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
  // Zero and negative steps: equal review times, and clocks that run behind.
  dt: fc.integer({ min: -2, max: 60 }),
  version: fc.integer({ min: 0, max: 2 }),
});
const actionArb = fc.oneof(
  { weight: 6, arbitrary: reviewArb },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('undo' as const), dev, pick: fc.nat(20) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('params' as const),
      dev,
      deck,
      version: fc.integer({ min: 1, max: 2 }),
      retention: fc.constantFrom(0.8, 0.95),
      reschedule: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('retention' as const),
      dev,
      deck,
      retention: fc.constantFrom(0.8, 0.95),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('move' as const), dev, note, deck }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('delete' as const), dev, deck }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('create' as const), dev, deck }) },
);
type Action = typeof actionArb extends fc.Arbitrary<infer A> ? A : never;

function buildLog(actions: readonly Action[]): { setup: FlashEvent[]; log: FlashEvent[] } {
  const factories = [
    createEventFactory('dev-a', 0, createHlcState('dev-a', T0)),
    createEventFactory('dev-b', 0, createHlcState('dev-b', T0)),
  ] as const;
  const createDeck = (f: (typeof factories)[number], d: number, at: number) =>
    f.create(
      'DeckCreated',
      {
        deck_id: DECKS[d] ?? DECKS[0],
        name: 'D',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      at,
    );
  const putNote = (f: (typeof factories)[number], i: number, d: number, at: number) =>
    f.create(
      'NoteUpserted',
      {
        note_id: noteId(i),
        deck_id: DECKS[d] ?? DECKS[0],
        source_key: `n${i}`,
        fields: { word: `w${i}`, meaning: `m${i}` },
      },
      at,
    );
  const [first] = factories;
  const setup: FlashEvent[] = [
    createDeck(first, 0, T0),
    createDeck(first, 1, T0),
    ...NOTES.map((i) => putNote(first, i, 0, T0)),
  ];
  const reviewIds: string[] = [];
  let clock = T0 + HOUR;
  const log = actions.flatMap((a, n): FlashEvent[] => {
    const f = factories[a.dev] ?? first;
    if (a.kind === 'review') clock += a.dt * HOUR;
    switch (a.kind) {
      case 'review': {
        const reviewId = `r${n}`;
        reviewIds.push(reviewId);
        return [
          f.create(
            'ReviewRecorded',
            {
              review_id: reviewId,
              card_id: cardId(a.note),
              rating: a.rating,
              reviewed_at: clock,
              tz_offset: a.dev * 60,
              duration_ms: 1000,
              answer_mode: 'flip',
              fsrs_params_version: a.version,
              resulting_due_at: clock,
            },
            clock,
          ),
        ];
      }
      case 'undo': {
        const id = reviewIds[a.pick % Math.max(1, reviewIds.length)];
        return id === undefined ? [] : [f.create('ReviewUndone', { review_id: id }, clock)];
      }
      case 'params':
        return [
          f.create(
            'DeckFSRSParamsChanged',
            {
              deck_id: DECKS[a.deck] ?? DECKS[0],
              params_version: a.version,
              effective_from: clock,
              params: { request_retention: a.retention },
              reschedule_existing: a.reschedule,
            },
            clock,
          ),
        ];
      case 'retention':
        return [
          f.create(
            'DeckSettingsChanged',
            {
              deck_id: DECKS[a.deck] ?? DECKS[0],
              settings: { target_retention: a.retention },
            },
            clock,
          ),
        ];
      case 'move':
        return [putNote(f, a.note, a.deck, clock)];
      case 'delete':
        return [f.create('DeckDeleted', { deck_id: DECKS[a.deck] ?? DECKS[0] }, clock)];
      case 'create':
        return [createDeck(f, a.deck, clock)];
    }
  });
  return { setup, log };
}

/** Every card as applied so far equals the card its own full replay gives. */
function expectFullyReplayed(state: CollectionState): void {
  for (const id of [...state.cards.keys()]) {
    const applied = state.cards.get(id);
    expect(applied).toEqual(replaySingleCard(state, id));
  }
}

const review = (at: number, extra: Partial<Extract<Action, { kind: 'review' }>> = {}): Action => ({
  kind: 'review',
  dev: 0,
  note: 0,
  rating: 3,
  dt: at,
  version: 0,
  ...extra,
});

describe('new reviews continue a card schedule', () => {
  it('equals a full replay after every batch, in any delivery order', () => {
    fc.assert(
      fc.property(
        fc
          .array(actionArb, { minLength: 2, maxLength: 24 })
          .map(buildLog)
          .chain(({ setup, log }) =>
            fc.record({
              setup: fc.constant(setup),
              log: fc.constant(log),
              order: fc.oneof(
                fc.constant(log),
                fc.shuffledSubarray(log, { minLength: log.length, maxLength: log.length }),
              ),
            }),
          ),
        fc.integer({ min: 1, max: 5 }),
        fc.boolean(),
        ({ setup, log, order }, chunk, rehydrate) => {
          let state = applyEvents(createEmptyState(), setup);
          for (let i = 0; i < order.length; i += chunk) {
            applyEvents(state, order.slice(i, i + chunk));
            // Checked on a copy: the check itself replays every card in full.
            const copy = deserializeCollectionState(structuredClone(serializeLocalSnapshot(state)));
            expectFullyReplayed(copy);
            if (rehydrate) {
              state = deserializeCollectionState(structuredClone(serializeLocalSnapshot(state)));
            }
          }
          const atOnce = applyEvents(createEmptyState(), [...setup, ...log]);
          expect(state.cards).toEqual(atOnce.cards);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('continues from the stored schedule rather than replaying the history', () => {
    const { setup, log } = buildLog([review(1), review(48), review(48)]);
    const state = applyEvents(createEmptyState(), [...setup, ...log.slice(0, 2)]);
    const card = state.cards.get(cardId(0));
    if (!card) throw new Error('no card');
    // A marker only a continued schedule can carry over: lapses 7 is not in the history.
    card.schedule = { ...card.schedule, lapses: 7 };
    applyEvents(state, log.slice(2));
    expect(state.cards.get(cardId(0))?.schedule).toMatchObject({ reps: 3, lapses: 7 });
  });

  it('replays in full from a schedule another build computed', () => {
    const { setup, log } = buildLog([review(1), review(48), review(48)]);
    const whole = applyEvents(createEmptyState(), [...setup, ...log]);
    for (const version of [undefined, SCHEDULE_VERSION - 1, SCHEDULE_VERSION + 1]) {
      const snapshot = structuredClone(
        serializeLocalSnapshot(applyEvents(createEmptyState(), [...setup, ...log.slice(0, 2)])),
      );
      for (const card of snapshot.cards) {
        if (card.schedule.reps === 0) continue;
        card.schedule.stability += 5;
        if (version === undefined) delete card.schedule.version;
        else card.schedule.version = version;
      }
      const state = applyEvents(deserializeCollectionState(snapshot), log.slice(2));
      expect(state.cards).toEqual(whole.cards);
    }
  });

  it('has a schedule version for this ts-fsrs', () => {
    // Fails on a ts-fsrs upgrade. Raise SCHEDULE_VERSION if any schedule can change, then update.
    expect([FSRSVersion, SCHEDULE_VERSION]).toEqual(['v6.0.1', 1]);
  });

  it('replays in full when a counted review was undone through another card', () => {
    // One review id on two cards: undoing it marks only the card that got it last.
    const { setup, log } = buildLog([
      review(1),
      review(48),
      review(1, { note: 1 }),
      { kind: 'undo', dev: 0, pick: 0 },
      review(48),
      review(48),
    ]);
    const [x, y, onOther, undo, p, q] = log;
    if (!x || !y || !onOther || !undo || !p || !q) throw new Error('no log');
    onOther.payload = { ...(onOther.payload as object), review_id: 'r0' };
    const state = applyEvents(createEmptyState(), setup);
    for (const batch of [[x, y], [onOther], [undo], [p, q]]) applyEvents(state, batch);
    const id = cardId(0);
    const applied = state.cards.get(id);
    expect(applied?.schedule.reps).toBe(3);
    expect(applied).toEqual(replaySingleCard(state, id));
  });

  it('replays in full when a late review sorts before one already counted', () => {
    const { setup, log } = buildLog([review(1), review(48), review(48)]);
    const [a, b, c] = log;
    if (!a || !b || !c) throw new Error('no log');
    const state = applyEvents(createEmptyState(), [...setup, a, c]);
    applyEvents(state, [b]);
    expect(state.cards).toEqual(applyEvents(createEmptyState(), [...setup, ...log]).cards);
  });

  it('replays in full when the batch also undoes a counted review', () => {
    const { setup, log } = buildLog([
      review(1),
      review(48),
      review(48),
      { kind: 'undo', dev: 0, pick: 0 },
    ]);
    const state = applyEvents(createEmptyState(), [...setup, ...log.slice(0, 2)]);
    applyEvents(state, log.slice(2));
    expect(state.cards.get(cardId(0))?.schedule.reps).toBe(2);
    expect(state.cards).toEqual(applyEvents(createEmptyState(), [...setup, ...log]).cards);
  });
});
