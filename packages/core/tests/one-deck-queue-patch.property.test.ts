import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  type CollectionState,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';
import { buildStudyQueue } from '../src/study/queue.ts';

/*
 * A one-deck study queue walks `state.cardIdsByDeck` (study/queue.ts). On the main thread that
 * index is kept by `mergeStatePatch` (the replay Worker's patches, ui/state/syncRunner.ts) and by
 * snapshot hydration, not by replay. Drive that path with moves between decks, deck deletes and
 * recreates, archives, suspends and reviews, and check each deck's queue equals the one built
 * from an index regrouped from every card (a full scan) and the one of a plain replay.
 */

const DECKS = ['deck-a', 'deck-b', 'deck-c'];
const NOTES = 5;
const LAYOUT = 'layout:vocab-ko:recognition';
const T0 = Date.UTC(2026, 3, 1, 10, 0, 0);

type Op =
  | { kind: 'upsert'; note: number; deck: number }
  | { kind: 'review'; note: number; rating: ReviewRating }
  | { kind: 'archive' | 'restore' | 'suspend' | 'unsuspend'; note: number }
  | { kind: 'deleteDeck' | 'createDeck'; deck: number };

const noteIdx = fc.integer({ min: 0, max: NOTES - 1 });
const deckIdx = fc.integer({ min: 0, max: DECKS.length - 1 });
const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('upsert' as const), note: noteIdx, deck: deckIdx }),
  fc.record({
    kind: fc.constant('review' as const),
    note: noteIdx,
    rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
  }),
  fc.record({
    kind: fc.constantFrom('archive' as const, 'restore' as const),
    note: noteIdx,
  }),
  fc.record({
    kind: fc.constantFrom('suspend' as const, 'unsuspend' as const),
    note: noteIdx,
  }),
  fc.record({
    kind: fc.constantFrom('deleteDeck' as const, 'createDeck' as const),
    deck: deckIdx,
  }),
);

const noteId = (i: number) => `note-${i}`;
const cardId = (i: number) => deriveCardId(noteId(i), LAYOUT, 0);

function buildEvents(ops: readonly Op[]): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  let clock = T0;
  const deck = (i: number): FlashEvent =>
    f.create(
      'DeckCreated',
      {
        deck_id: DECKS[i] as string,
        name: `Deck ${i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: clock,
      },
      clock,
    );
  const upsert = (note: number, d: number): FlashEvent =>
    f.create(
      'NoteUpserted',
      {
        note_id: noteId(note),
        deck_id: DECKS[d] as string,
        source_key: `k${note}`,
        fields: { word: `w${note}`, meaning: `m${note}` },
        created_order: note,
      },
      clock,
    );
  const events: FlashEvent[] = DECKS.map((_, i) => deck(i));
  for (let i = 0; i < NOTES; i += 1) events.push(upsert(i, i % DECKS.length));
  let reviews = 0;
  for (const op of ops) {
    clock += 60_000;
    switch (op.kind) {
      case 'upsert':
        events.push(upsert(op.note, op.deck));
        break;
      case 'review':
        reviews += 1;
        events.push(
          f.create(
            'ReviewRecorded',
            {
              review_id: `rev-${reviews}`,
              card_id: cardId(op.note),
              rating: op.rating,
              reviewed_at: clock,
              tz_offset: 0,
              duration_ms: 500,
              answer_mode: 'flip',
              fsrs_params_version: 0,
              resulting_due_at: clock + 60_000,
            },
            clock,
          ),
        );
        break;
      case 'archive':
        events.push(f.create('NoteArchived', { note_id: noteId(op.note) }, clock));
        break;
      case 'restore':
        events.push(f.create('NoteRestored', { note_id: noteId(op.note) }, clock));
        break;
      case 'suspend':
        events.push(f.create('CardSuspended', { card_id: cardId(op.note) }, clock));
        break;
      case 'unsuspend':
        events.push(f.create('CardUnsuspended', { card_id: cardId(op.note) }, clock));
        break;
      case 'deleteDeck':
        events.push(f.create('DeckDeleted', { deck_id: DECKS[op.deck] as string }, clock));
        break;
      case 'createDeck':
        events.push(deck(op.deck));
        break;
    }
  }
  return events;
}

/** `cardIdsByDeck` regrouped from every card: what a full scan of `state.cards` sees. */
function scannedIndex(state: CollectionState): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const card of state.cards.values()) {
    const ids = index.get(card.deck_id) ?? new Set<string>();
    ids.add(card.id);
    index.set(card.deck_id, ids);
  }
  return index;
}

function expectOneDeckQueuesMatch(main: CollectionState, direct: CollectionState, nowMs: number) {
  expect(main.cardIdsByDeck).toEqual(scannedIndex(main));
  const fullScan: CollectionState = { ...main, cardIdsByDeck: scannedIndex(main) };
  for (const deckId of DECKS) {
    const opts = { deckId, nowMs, tzOffsetMinutes: 0 };
    const queue = buildStudyQueue(main, opts);
    expect(queue).toEqual(buildStudyQueue(fullScan, opts));
    expect(queue).toEqual(buildStudyQueue(direct, opts));
  }
}

describe('one-deck queue after Worker patches', () => {
  it('equals the full-scan queue under moves, deletes, archives, suspends and reviews', async () => {
    await fc.assert(
      fc.property(
        fc.array(opArb, { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 1, max: 6 }),
        fc.option(fc.integer({ min: 0, max: 40 }), { nil: undefined }),
        (ops, batchSize, hydrateAt) => {
          const events = buildEvents(ops);
          const nowMs = T0 + (ops.length + 2) * 60_000 + 86_400_000;
          const direct = createEmptyState();
          let worker = createEmptyState();
          let main = createEmptyState();
          for (let i = 0; i < events.length; i += batchSize) {
            if (hydrateAt !== undefined && i >= hydrateAt && i < hydrateAt + batchSize) {
              // Boot from a snapshot: both sides hydrate it, then patches resume.
              const snapshot = JSON.stringify(serializeCollectionState(main));
              main = deserializeCollectionState(JSON.parse(snapshot));
              worker = deserializeCollectionState(JSON.parse(snapshot));
            }
            const batch = events.slice(i, i + batchSize);
            applyEvents(direct, batch);
            const patch = computeStatePatch(worker, batch);
            mergeStatePatch(main, JSON.parse(JSON.stringify(patch)));
            expectOneDeckQueuesMatch(main, direct, nowMs);
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
