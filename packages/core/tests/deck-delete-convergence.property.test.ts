import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  createEmptyState,
  createEventFactory,
  type CollectionState,
} from '../src/events/replay.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';
import { compareCodeUnits } from '../src/compare.ts';
import { replayChunked, shuffleWithSeed } from './helpers/delivery-orders.ts';
import { installDeckPurge } from '../src/events/deck-purge.ts';

installDeckPurge();

const DECK = 'deck-prop-del';
const LAYOUT = 'layout:vocab-ko:recognition';
const KEYS = ['n1', 'n2', 'n3'];

/**
 * Everything visible, plus every register and pending patch a later event reads. Floors are left
 * out: a device that purged a note with its deck gone floors every layout's card ids, one that
 * still had the deck only its note type's (the extra floors name cards that can never exist).
 */
function canonical(state: CollectionState) {
  const sorted = <T>(m: Map<string, T>) =>
    [...m.entries()].sort(([a], [b]) => compareCodeUnits(a, b));
  return {
    decks: sorted(state.decks),
    notes: sorted(state.notes).map(([id, n]) => [
      id,
      { ...n, fields: Object.fromEntries(sorted(new Map(Object.entries(n.fields)))) },
    ]),
    cards: sorted(state.cards),
    reviews: sorted(state.reviewsByCard).map(([id, list]) => [
      id,
      [...list].sort((a, b) => compareCodeUnits(a.review_id, b.review_id)),
    ]),
    fsrs: sorted(state.deckFsrsParams),
    pending: sorted(state.pendingDeckPatches),
    archived: sorted(state.noteArchivedState),
    registers: sorted(state.fieldHlcs).filter(([k]) => !k.endsWith(':floor')),
    retained: state.unknownEvents.map((ev) => ev.id).sort(compareCodeUnits),
  };
}

const dt = fc.integer({ min: 1, max: 50_000 });
const device = fc.integer({ min: 0, max: 2 });
const note = fc.integer({ min: 0, max: 2 });

const actionArb = fc.oneof(
  fc.record({ kind: fc.constant('edit' as const), device, note, value: fc.string(), dt }),
  fc.record({ kind: fc.constant('archive' as const), device, note, on: fc.boolean(), dt }),
  fc.record({
    kind: fc.constant('review' as const),
    device,
    note,
    rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
    dt,
  }),
  fc.record({ kind: fc.constant('undo' as const), device, pick: fc.nat(20), dt }),
  fc.record({ kind: fc.constant('settings' as const), device, n: fc.constantFrom(5, 20), dt }),
  fc.record({ kind: fc.constant('fsrs' as const), device, version: fc.constantFrom(1, 2), dt }),
  fc.record({ kind: fc.constant('link' as const), device, uri: fc.constantFrom('s1', 's2'), dt }),
  fc.record({ kind: fc.constant('unlink' as const), device, dt }),
  fc.record({ kind: fc.constant('deckArchive' as const), device, on: fc.boolean(), dt }),
  fc.record({ kind: fc.constant('create' as const), device, dt }),
  fc.record({ kind: fc.constant('delete' as const), device, dt }),
  fc.record({ kind: fc.constant('tag' as const), device, note, dt }),
  fc.record({ kind: fc.constant('suspend' as const), device, note, on: fc.boolean(), dt }),
  fc.record({ kind: fc.constant('describe' as const), device, value: fc.string(), dt }),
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

function buildEvents(actions: readonly Action[]): FlashEvent[] {
  const base = Date.UTC(2026, 0, 1, 10, 0, 0);
  const factories = [
    createEventFactory('dev-a', 0, createHlcState('dev-a', base)),
    createEventFactory('dev-b', 0, createHlcState('dev-b', base + 300)),
    createEventFactory('dev-c', 0, createHlcState('dev-c', base - 200)),
  ] as const;
  const events: FlashEvent[] = [];
  const reviewIds: string[] = [];
  const noteId = (i: number) => deriveNoteId(DECK, KEYS[i] ?? 'n1');
  const createDeck = (f: (typeof factories)[number], at: number) =>
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Prop deck',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: at,
      },
      at,
    );
  events.push(createDeck(factories[0], base));
  KEYS.forEach((key, i) =>
    events.push(
      factories[0].create(
        'NoteUpserted',
        {
          note_id: noteId(i),
          deck_id: DECK,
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
              deck_id: DECK,
              source_key: KEYS[act.note] ?? 'n1',
              fields: { word: act.value },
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
              card_id: deriveCardId(noteId(act.note), LAYOUT, 0),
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
            { deck_id: DECK, name: `Deck ${act.n}`, settings: { new_cards_per_day: act.n } },
            clock,
          ),
        );
        break;
      case 'fsrs':
        events.push(
          f.create(
            'DeckFSRSParamsChanged',
            {
              deck_id: DECK,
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
              target_id: DECK,
              source: { kind: 'google_sheets', uri: act.uri },
            },
            clock,
          ),
        );
        break;
      case 'unlink':
        events.push(f.create('SourceUnlinked', { target_kind: 'deck', target_id: DECK }, clock));
        break;
      case 'deckArchive':
        events.push(f.create('DeckSettingsChanged', { deck_id: DECK, archived: act.on }, clock));
        break;
      case 'create':
        events.push(createDeck(f, clock));
        break;
      case 'delete':
        events.push(f.create('DeckDeleted', { deck_id: DECK }, clock));
        break;
      case 'tag':
        events.push(
          f.create('NoteTagsAdded', { note_id: noteId(act.note), tags: ['leech'] }, clock),
        );
        break;
      case 'describe':
        events.push(
          f.create('DeckDescriptionChanged', { deck_id: DECK, description: act.value }, clock),
        );
        break;
      case 'suspend':
        events.push(
          f.create(
            act.on ? 'CardSuspended' : 'CardUnsuspended',
            { card_id: deriveCardId(noteId(act.note), LAYOUT, 0) },
            clock,
          ),
        );
        break;
    }
  }
  return events;
}

describe('DeckDeleted convergence (fast-check property test)', () => {
  it('reaches the same state under any delivery order, chunking and duplication', () => {
    fc.assert(
      fc.property(
        fc.array(actionArb, { minLength: 5, maxLength: 30 }),
        fc.integer({ min: 1, max: 10_000 }),
        (actions, seed) => {
          // At least one delete, so every run exercises the tombstone.
          const events = buildEvents([...actions, { kind: 'delete', device: 1, dt: 1 }]);
          const reference = canonical(replayChunked(events, events.length));
          const orders = [
            replayChunked([...events].reverse(), 3),
            viaWorkerPatches(shuffleWithSeed(events, seed + 2), 3),
            replayChunked(shuffleWithSeed(events, seed), 1),
            replayChunked(
              [...shuffleWithSeed(events, seed + 1), ...shuffleWithSeed(events.slice(0, 6), seed)],
              2,
            ),
          ];
          for (const state of orders) expect(canonical(state)).toEqual(reference);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('never shows content written before the last delete', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { minLength: 5, maxLength: 30 }), (actions) => {
        const events = buildEvents([...actions, { kind: 'delete', device: 0, dt: 1 }]);
        const state = replayChunked(events, 4);
        // The final delete comes last: nothing of the deck may be left.
        expect(state.decks.size).toBe(0);
        expect(state.notes.size).toBe(0);
        expect(state.cards.size).toBe(0);
        expect(state.reviewsByCard.size).toBe(0);
        expect(state.unknownEvents).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });
});
