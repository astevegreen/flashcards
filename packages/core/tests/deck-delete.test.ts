import { describe, expect, it, vi } from 'vitest';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  replayAllEvents,
  type CollectionState,
  type EventFactory,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import { SERIALIZED_STATE_FORMAT_VERSION } from '../src/events/snapshot-format.ts';
import type { FlashEvent, KnownEvent } from '../src/events/types.ts';
import { getDeckDescription } from '../src/decks/description.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import { replayChunked } from './helpers/delivery-orders.ts';
import { installDeckPurge } from '../src/events/deck-purge.ts';

installDeckPurge();

const DECK = 'deck-del';
const LAYOUT = 'layout:vocab-ko:recognition';
const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);

function noteId(key: string): string {
  return deriveNoteId(DECK, key);
}

function cardId(key: string): string {
  return deriveCardId(noteId(key), LAYOUT, 0);
}

function created(f: EventFactory, at: number, name = 'Words'): KnownEvent {
  return f.create(
    'DeckCreated',
    {
      deck_id: DECK,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: at,
    },
    at,
  );
}

function upsert(f: EventFactory, key: string, at: number, word = key): KnownEvent {
  return f.create(
    'NoteUpserted',
    {
      note_id: noteId(key),
      deck_id: DECK,
      source_key: key,
      fields: { word, meaning: `${word} meaning` },
    },
    at,
  );
}

function review(f: EventFactory, key: string, at: number, id = `rev-${key}-${at}`): KnownEvent {
  return f.create(
    'ReviewRecorded',
    {
      review_id: id,
      card_id: cardId(key),
      rating: 3,
      reviewed_at: at,
      tz_offset: 0,
      duration_ms: 1000,
      answer_mode: 'flip',
      fsrs_params_version: 0,
      resulting_due_at: at + 86_400_000,
    },
    at,
  );
}

function deleted(f: EventFactory, at: number, deckId = DECK): KnownEvent {
  return f.create('DeckDeleted', { deck_id: deckId }, at);
}

function factory(device: string, at = T0): EventFactory {
  return createEventFactory(device, 0, createHlcState(device, at));
}

/** A deck with two notes and a review, then archived (the only state the UI deletes from). */
function archivedDeck(f: EventFactory): KnownEvent[] {
  return [
    created(f, T0),
    upsert(f, 'a', T0 + 1),
    upsert(f, 'b', T0 + 2),
    review(f, 'a', T0 + 3),
    f.create('DeckSettingsChanged', { deck_id: DECK, archived: true }, T0 + 4),
  ];
}

/** What a user sees of the collection, plus everything a later event could bring back. */
function view(state: CollectionState) {
  const sorted = <T>(m: Map<string, T>) => [...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    decks: sorted(state.decks),
    notes: sorted(state.notes),
    cards: sorted(state.cards),
    reviews: sorted(state.reviewsByCard),
    fsrs: sorted(state.deckFsrsParams),
    pending: sorted(state.pendingDeckPatches),
    archived: sorted(state.noteArchivedState),
    registers: sorted(state.fieldHlcs).filter(([k]) => !k.endsWith(':floor')),
  };
}

function deckRegisters(state: CollectionState, id: string): string[] {
  return [...state.fieldHlcs.keys()].filter(
    (k) => k.startsWith(`deck:${id}:`) || k.startsWith(`note:${noteId('a')}:`),
  );
}

describe('DeckDeleted', () => {
  it('removes the deck, its notes, cards and review history', () => {
    const f = factory('dev-a');
    const events = [...archivedDeck(f), deleted(f, T0 + 10)];
    const state = replayAllEvents(events);
    expect(state.decks.has(DECK)).toBe(false);
    expect(state.notes.size).toBe(0);
    expect(state.cards.size).toBe(0);
    expect(state.reviewsByCard.size).toBe(0);
    expect(state.reviewIdToCardId.size).toBe(0);
    expect(state.noteIdsByDeck.has(DECK)).toBe(false);
    expect(state.pendingDeckPatches.get(DECK)).toEqual({ settings: {}, created_at: T0 });
    // Only the tombstone and the floors stay.
    expect(deckRegisters(state, DECK)).toEqual([
      `deck:${DECK}:deleted`,
      `note:${noteId('a')}:floor`,
    ]);
  });

  it('drops an older event that arrives after the delete', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const late = [upsert(b, 'c', T0 + 5), review(b, 'b', T0 + 6), upsert(b, 'a', T0 + 7, 'edit')];
    const state = replayAllEvents([...archivedDeck(a), deleted(a, T0 + 10)]);
    applyEvents(state, late);
    expect(state.notes.size).toBe(0);
    expect(state.reviewsByCard.size).toBe(0);
    expect(state.decks.has(DECK)).toBe(false);
  });

  it('drops older deck settings, source links and FSRS params after the delete', () => {
    const a = factory('dev-a');
    const state = replayAllEvents([...archivedDeck(a), deleted(a, T0 + 10)]);
    const b = factory('dev-b', T0 - 1000);
    applyEvents(state, [
      b.create('DeckSettingsChanged', { deck_id: DECK, name: 'Old' }, T0 + 5),
      b.create(
        'SourceLinked',
        { target_kind: 'deck', target_id: DECK, source: { kind: 'google_sheets', uri: 's' } },
        T0 + 6,
      ),
      b.create(
        'DeckFSRSParamsChanged',
        {
          deck_id: DECK,
          params_version: 1,
          effective_from: T0,
          params: { request_retention: 0.85, enable_fuzz: false },
        },
        T0 + 7,
      ),
    ]);
    expect(state.pendingDeckPatches.get(DECK)).toEqual({ settings: {}, created_at: T0 });
    expect(state.deckFsrsParams.has(DECK)).toBe(false);
  });

  it('keeps events after the delete: a later create makes a fresh deck', () => {
    const f = factory('dev-a');
    const state = replayAllEvents([
      ...archivedDeck(f),
      deleted(f, T0 + 10),
      created(f, T0 + 20, 'Words again'),
      upsert(f, 'a', T0 + 21, 'fresh'),
    ]);
    const deck = state.decks.get(DECK);
    expect(deck?.name).toBe('Words again');
    expect(deck?.archived).toBe(false);
    // The earliest create's time survives, so every merge order agrees on it.
    expect(deck?.created_at).toBe(T0);
    expect([...state.notes.values()].map((n) => n.fields)).toEqual([
      { word: 'fresh', meaning: 'fresh meaning' },
    ]);
    // The new card starts without the deleted review history.
    expect(state.reviewsByCard.size).toBe(0);
    expect(state.cards.get(cardId('a'))?.schedule.reps).toBe(0);
  });

  it('trims a deck recreated before the delete arrived to what came after the delete', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const before = archivedDeck(a);
    const del = deleted(a, T0 + 10);
    const after = [
      created(b, T0 + 20, 'Again'),
      upsert(b, 'a', T0 + 21, 'new'),
      review(b, 'a', T0 + 22),
    ];
    const late = replayAllEvents([...before, ...after]);
    applyEvents(late, [del]);
    const inOrder = replayAllEvents([...before, del, ...after]);
    expect(view(late)).toEqual(view(inOrder));
    expect(late.decks.get(DECK)?.archived).toBe(false);
    expect(late.notes.size).toBe(1);
    expect(late.reviewsByCard.get(cardId('a'))?.map((r) => r.review_id)).toEqual([
      `rev-a-${T0 + 22}`,
    ]);
  });

  it('a newer delete raises the floors of notes the older delete already removed', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const first = deleted(a, T0 + 10);
    const between = [created(b, T0 + 20), upsert(b, 'a', T0 + 21), review(b, 'a', T0 + 22)];
    const second = deleted(b, T0 + 30);
    const all = [...archivedDeck(a), first, ...between, second];
    const reference = replayAllEvents(all);
    expect(reference.notes.size).toBe(0);
    expect(reference.reviewsByCard.size).toBe(0);
    // The second delete first, then the rest one event at a time, then reversed.
    expect(view(replayChunked([second, ...all], 1))).toEqual(view(reference));
    expect(view(replayChunked([...all].reverse(), 1))).toEqual(view(reference));
    expect(view(replayChunked([...archivedDeck(a), first, second, ...between], 2))).toEqual(
      view(reference),
    );
  });

  it('ignores a delete of a deck it never saw, until the deck arrives', () => {
    const a = factory('dev-a');
    const state = createEmptyState();
    const deck = archivedDeck(a);
    applyEvents(state, [deleted(a, T0 + 10)]);
    expect(state.decks.size).toBe(0);
    applyEvents(state, deck);
    expect(state.decks.size).toBe(0);
    expect(state.notes.size).toBe(0);
    expect(state.reviewsByCard.size).toBe(0);
  });

  it('drops a retained deck description written before the delete', () => {
    const a = factory('dev-a');
    const describe = a.create(
      'DeckDescriptionChanged',
      { deck_id: DECK, description: 'Old text' },
      T0 + 5,
    );
    const state = replayAllEvents([
      ...archivedDeck(a),
      describe,
      deleted(a, T0 + 10),
      created(a, T0 + 20),
    ]);
    expect(getDeckDescription(state, DECK)).toBe('');
  });

  it('matches between the Worker patch and a direct replay', () => {
    const a = factory('dev-a');
    const before = archivedDeck(a);
    const del = deleted(a, T0 + 10);
    const direct = replayAllEvents([...before, del]);
    const worker = replayAllEvents(before);
    const main = replayAllEvents(before);
    const patch = computeStatePatch(worker, [del]);
    // The patch is what crosses the Worker boundary: it must survive structured cloning.
    mergeStatePatch(main, structuredClone(patch));
    expect(view(main)).toEqual(view(direct));
    expect(main.cardIdsByNote.size).toBe(0);
    expect(main.reviewIdToCardId.size).toBe(0);
    expect(main.noteIdsByDeck.has(DECK)).toBe(false);
  });

  it('round-trips the tombstone through a snapshot', () => {
    const a = factory('dev-a');
    const state = replayAllEvents([...archivedDeck(a), deleted(a, T0 + 10)]);
    const serialized = serializeCollectionState(state);
    expect(serialized.formatVersion).toBe(SERIALIZED_STATE_FORMAT_VERSION);
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    expect(view(hydrated)).toEqual(view(state));
    const b = factory('dev-b', T0 - 1000);
    applyEvents(hydrated, [upsert(b, 'z', T0 + 5), review(b, 'a', T0 + 6)]);
    expect(hydrated.notes.size).toBe(0);
    expect(hydrated.reviewsByCard.size).toBe(0);
  });

  it('applies a delete an older build kept as unknown when it hydrates the snapshot', () => {
    const a = factory('dev-a');
    const before = archivedDeck(a);
    const del = deleted(a, T0 + 10);
    // An older build: the delete sits in `unknownEvents` and the deck is all there.
    const old = replayAllEvents(before);
    old.unknownEvents.push(del);
    const serialized = { ...serializeCollectionState(old), formatVersion: 5 };
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    const reference = replayAllEvents([...before, del]);
    expect(view(hydrated)).toEqual(view(reference));
    expect(hydrated.unknownEvents).toEqual([]);
  });
});

describe('DeckDeleted, relink after delete', () => {
  it('linking the same Sheet again makes a fresh deck with the same ids', () => {
    const a = factory('dev-a');
    const source = { kind: 'google_sheets' as const, uri: 'sheet-1' };
    const link = (at: number): FlashEvent[] => [
      a.create(
        'DeckCreated',
        {
          deck_id: DECK,
          name: 'Sheet deck',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          source,
          created_at: at,
        },
        at,
      ),
      upsert(a, 'a', at + 1),
      upsert(a, 'b', at + 2),
    ];
    const before = [
      ...link(T0),
      review(a, 'a', T0 + 3),
      a.create('DeckSettingsChanged', { deck_id: DECK, archived: true }, T0 + 4),
      deleted(a, T0 + 10),
    ];
    const relink = link(T0 + 100);
    const state = replayAllEvents(before);
    applyEvents(state, relink);
    const deck = state.decks.get(DECK);
    expect(deck?.source).toEqual(source);
    expect(deck?.archived).toBe(false);
    expect(state.notes.size).toBe(2);
    expect(state.cards.size).toBe(2);
    expect(state.reviewsByCard.size).toBe(0);
    // A device that missed all of it and gets the events newest first agrees.
    const replayed = replayChunked([...before, ...relink].reverse(), 1);
    expect(view(replayed)).toEqual(view(state));
  });
});

describe('DeckDeleted, purge not installed', () => {
  it('keeps the delete as unknown until the next hydration applies it', async () => {
    vi.resetModules();
    const fresh = await import('../src/events/replay.ts');
    const f = fresh.createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
    const events = [created(f, T0), upsert(f, 'a', T0 + 1), deleted(f, T0 + 10)];
    const state = fresh.applyEvents(fresh.createEmptyState(), events);
    expect(state.decks.has(DECK)).toBe(true);
    expect(state.unknownEvents.map((e) => e.type)).toEqual(['DeckDeleted']);
    // Hydrating installs the purge and applies the retained delete, as a full replay would.
    const snapshot = await import('../src/events/snapshot.ts');
    const hydrated = snapshot.deserializeCollectionState(snapshot.serializeCollectionState(state));
    expect(hydrated.unknownEvents).toEqual([]);
    expect(view(hydrated)).toEqual(view(replayAllEvents(events)));
  });
});
