import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getActiveReviews,
  type CollectionState,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';
import { compareCodeUnits } from '../src/compare.ts';
import { replayChunked, shuffleWithSeed } from './helpers/delivery-orders.ts';

const DECKS = ['deck-prop-d', 'deck-prop-e'] as const;
const LAYOUT = 'layout:vocab-ko:recognition';
const KEYS = ['n1', 'n2', 'n3'];

const sorted = <T>(m: ReadonlyMap<string, T>) =>
  [...m.entries()].sort(([a], [b]) => compareCodeUnits(a, b));

/**
 * Everything a user sees (decks, notes, cards with their FSRS state, the reviews the UI reads),
 * plus what a later event reads: the hidden decks and notes, every register and pending patch.
 */
function canonical(state: CollectionState) {
  const notes = (m: ReadonlyMap<string, { fields: Record<string, string> }>) =>
    sorted(m).map(([id, n]) => [
      id,
      { ...n, fields: Object.fromEntries(sorted(new Map(Object.entries(n.fields)))) },
    ]);
  return {
    decks: sorted(state.decks),
    deletedDecks: sorted(state.deletedDecks),
    notes: notes(state.notes),
    deletedNotes: notes(state.deletedNotes),
    notesByDeck: sorted(state.noteIdsByDeck).map(([id, s]) => [id, [...s].sort(compareCodeUnits)]),
    cards: sorted(state.cards),
    activeReviews: sorted(state.cards).map(([id]) => [
      id,
      getActiveReviews(state, id).map((r) => r.review_id),
    ]),
    fsrs: sorted(state.deckFsrsParams),
    pending: sorted(state.pendingDeckPatches),
    archived: sorted(state.noteArchivedState),
    registers: sorted(state.fieldHlcs),
    retained: state.unknownEvents.map((ev) => ev.id).sort(compareCodeUnits),
  };
}

const dt = fc.integer({ min: 1, max: 50_000 });
const device = fc.integer({ min: 0, max: 2 });
const note = fc.integer({ min: 0, max: 2 });
const deck = fc.integer({ min: 0, max: 1 });

const actionArb = fc.oneof(
  fc.record({ kind: fc.constant('edit' as const), device, note, value: fc.string(), dt }),
  fc.record({ kind: fc.constant('move' as const), device, note, deck, dt }),
  fc.record({ kind: fc.constant('archive' as const), device, note, on: fc.boolean(), dt }),
  fc.record({
    kind: fc.constant('review' as const),
    device,
    note,
    rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
    dt,
  }),
  fc.record({ kind: fc.constant('undo' as const), device, pick: fc.nat(20), dt }),
  fc.record({
    kind: fc.constant('settings' as const),
    device,
    deck,
    n: fc.constantFrom(5, 20),
    dt,
  }),
  fc.record({
    kind: fc.constant('fsrs' as const),
    device,
    deck,
    version: fc.constantFrom(1, 2),
    dt,
  }),
  fc.record({
    kind: fc.constant('link' as const),
    device,
    deck,
    uri: fc.constantFrom('s1', 's2'),
    dt,
  }),
  fc.record({ kind: fc.constant('unlink' as const), device, deck, dt }),
  fc.record({ kind: fc.constant('deckArchive' as const), device, deck, on: fc.boolean(), dt }),
  fc.record({ kind: fc.constant('create' as const), device, deck, dt }),
  fc.record({ kind: fc.constant('delete' as const), device, deck, dt }),
  fc.record({ kind: fc.constant('tag' as const), device, note, dt }),
  fc.record({ kind: fc.constant('suspend' as const), device, note, on: fc.boolean(), dt }),
);

type Action = typeof actionArb extends fc.Arbitrary<infer A> ? A : never;

/** Replays `list` on a Worker state and merges each batch's patch into a main-thread state. */
function viaWorkerPatches(list: readonly FlashEvent[], chunk: number): CollectionState {
  const worker = createEmptyState();
  const main = createEmptyState();
  for (let i = 0; i < list.length; i += chunk) {
    mergeStatePatch(main, structuredClone(computeStatePatch(worker, list.slice(i, i + chunk))));
  }
  return main;
}

/**
 * Replays the first `at` events of `list`, saves a snapshot (serialized through JSON, as storage
 * keeps it), loads it into a fresh state, and replays the rest on top, `chunk` at a time.
 */
function viaSnapshot(list: readonly FlashEvent[], at: number, chunk: number): CollectionState {
  const split = at % (list.length + 1);
  const saved = JSON.parse(
    JSON.stringify(serializeCollectionState(replayChunked(list.slice(0, split), chunk))),
  ) as ReturnType<typeof serializeCollectionState>;
  const state = deserializeCollectionState(saved);
  const rest = list.slice(split);
  for (let i = 0; i < rest.length; i += chunk) applyEvents(state, rest.slice(i, i + chunk));
  return state;
}

const noteId = (i: number) => deriveNoteId(DECKS[0], KEYS[i] ?? 'n1');
const cardId = (i: number) => deriveCardId(noteId(i), LAYOUT, 0);

function buildEvents(actions: readonly Action[]): FlashEvent[] {
  const base = Date.UTC(2026, 0, 1, 10, 0, 0);
  const factories = [
    createEventFactory('dev-a', 0, createHlcState('dev-a', base)),
    createEventFactory('dev-b', 0, createHlcState('dev-b', base + 300)),
    createEventFactory('dev-c', 0, createHlcState('dev-c', base - 200)),
  ] as const;
  const events: FlashEvent[] = [];
  const reviewIds: string[] = [];
  const deckId = (i: number) => DECKS[i] ?? DECKS[0];
  const createDeck = (f: (typeof factories)[number], i: number, at: number) =>
    f.create(
      'DeckCreated',
      {
        deck_id: deckId(i),
        name: `Prop deck ${i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: at,
      },
      at,
    );
  events.push(createDeck(factories[0], 0, base), createDeck(factories[0], 1, base));
  KEYS.forEach((key, i) =>
    events.push(
      factories[0].create(
        'NoteUpserted',
        {
          note_id: noteId(i),
          deck_id: DECKS[0],
          source_key: key,
          fields: { word: `w${i}`, meaning: `m${i}` },
          created_order: i,
        },
        base + i + 1,
      ),
    ),
  );
  let clock = base + 1000;
  for (const act of actions) {
    clock += act.dt;
    const f = factories[act.device] ?? factories[0];
    switch (act.kind) {
      case 'edit':
        events.push(
          f.create(
            'NoteUpserted',
            {
              note_id: noteId(act.note),
              deck_id: DECKS[0],
              source_key: KEYS[act.note] ?? 'n1',
              fields: { word: act.value },
              fields_only: true,
            },
            clock,
          ),
        );
        break;
      case 'move':
        // Browse's "Move to deck" (or a relink re-upserting the row): a new `deck_id`.
        events.push(
          f.create(
            'NoteUpserted',
            {
              note_id: noteId(act.note),
              deck_id: deckId(act.deck),
              source_key: KEYS[act.note] ?? 'n1',
              fields: {},
            },
            clock,
          ),
        );
        break;
      case 'archive':
        events.push(
          f.create(act.on ? 'NoteArchived' : 'NoteRestored', { note_id: noteId(act.note) }, clock),
        );
        break;
      case 'review': {
        const id = `rev-${events.length}`;
        reviewIds.push(id);
        events.push(
          f.create(
            'ReviewRecorded',
            {
              review_id: id,
              card_id: cardId(act.note),
              rating: act.rating,
              reviewed_at: clock,
              tz_offset: 0,
              duration_ms: 1000,
              answer_mode: 'flip',
              fsrs_params_version: 0,
              resulting_due_at: clock + 60_000,
            },
            clock,
          ),
        );
        break;
      }
      case 'undo': {
        const id = reviewIds[act.pick % Math.max(1, reviewIds.length)];
        if (id !== undefined) events.push(f.create('ReviewUndone', { review_id: id }, clock));
        break;
      }
      case 'settings':
        events.push(
          f.create(
            'DeckSettingsChanged',
            {
              deck_id: deckId(act.deck),
              name: `Deck ${act.n}`,
              settings: { new_cards_per_day: act.n },
            },
            clock,
          ),
        );
        break;
      case 'fsrs':
        events.push(
          f.create(
            'DeckFSRSParamsChanged',
            {
              deck_id: deckId(act.deck),
              params_version: act.version,
              effective_from: clock,
              params: { request_retention: 0.85, enable_fuzz: false },
            },
            clock,
          ),
        );
        break;
      case 'link':
        events.push(
          f.create(
            'SourceLinked',
            {
              target_kind: 'deck',
              target_id: deckId(act.deck),
              source: { kind: 'google_sheets', uri: act.uri },
            },
            clock,
          ),
        );
        break;
      case 'unlink':
        events.push(
          f.create('SourceUnlinked', { target_kind: 'deck', target_id: deckId(act.deck) }, clock),
        );
        break;
      case 'deckArchive':
        events.push(
          f.create('DeckSettingsChanged', { deck_id: deckId(act.deck), archived: act.on }, clock),
        );
        break;
      case 'create':
        events.push(createDeck(f, act.deck, clock));
        break;
      case 'delete':
        events.push(f.create('DeckDeleted', { deck_id: deckId(act.deck) }, clock));
        break;
      case 'tag':
        events.push(
          f.create('NoteTagsAdded', { note_id: noteId(act.note), tags: ['leech'] }, clock),
        );
        break;
      case 'suspend':
        events.push(
          f.create(
            act.on ? 'CardSuspended' : 'CardUnsuspended',
            { card_id: cardId(act.note) },
            clock,
          ),
        );
        break;
    }
  }
  return events;
}

/** `actions` with a delete of the first deck spliced in at `at` (so not always the newest event). */
const withDelete = (actions: readonly Action[], at: number, device = 1): Action[] => {
  const i = at % (actions.length + 1);
  return [...actions.slice(0, i), { kind: 'delete', device, deck: 0, dt: 1 }, ...actions.slice(i)];
};

const actionsArb = fc.array(actionArb, { minLength: 5, maxLength: 30 });

/** The deck shows only with a create after its tombstone, its notes only by a later move, its cards only later reviews. */
function expectNothingBeforeDelete(state: CollectionState, id: string): void {
  const t = state.fieldHlcs.get(`deck:${id}:deleted`);
  if (t === undefined) return;
  const after = (key: string) => (state.fieldHlcs.get(key) ?? '') > t;
  expect(state.decks.has(id)).toBe(after(`deck:${id}:note_type_id`));
  for (const n of state.notes.values()) {
    if (n.deck_id === id) expect(after(`note:${n.id}:deck_id`)).toBe(true);
  }
  for (const card of state.cards.values()) {
    if (card.deck_id !== id) continue;
    for (const r of getActiveReviews(state, card.id)) expect(r.hlc > t).toBe(true);
  }
}

describe('DeckDeleted convergence (fast-check property test)', () => {
  it('reaches the same state under any delivery order, chunking and duplication', async () => {
    await fc.assert(
      fc.property(
        actionsArb,
        fc.nat(),
        fc.integer({ min: 1, max: 10_000 }),
        fc.nat(),
        (actions, at, seed, snapshotAt) => {
          const events = buildEvents(withDelete(actions, at));
          const reference = canonical(replayChunked(events, events.length));
          const orders = [
            replayChunked([...events].reverse(), 3),
            viaWorkerPatches(shuffleWithSeed(events, seed + 2), 3),
            replayChunked(shuffleWithSeed(events, seed), 1),
            replayChunked(
              [...shuffleWithSeed(events, seed + 1), ...shuffleWithSeed(events.slice(0, 8), seed)],
              2,
            ),
            // Through a snapshot mid-stream: before or after the delete, whichever the split lands on.
            viaSnapshot(shuffleWithSeed(events, seed + 3), snapshotAt, 2),
            viaSnapshot(events, snapshotAt, 1),
          ];
          for (const state of orders) expect(canonical(state)).toEqual(reference);
        },
      ),
      { numRuns: Number(process.env['DECK_DELETE_RUNS'] ?? 120) },
    );
  }, 60_000);

  it('shows nothing of a deleted deck written before its delete', async () => {
    await fc.assert(
      fc.property(actionsArb, fc.nat(), (actions, at) => {
        const events = buildEvents(withDelete(actions, at, 0));
        const state = replayChunked(events, 4);
        for (const id of DECKS) expectNothingBeforeDelete(state, id);
      }),
      { numRuns: 80 },
    );
  }, 60_000);
});
