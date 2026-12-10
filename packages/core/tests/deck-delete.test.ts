import { describe, expect, it } from 'vitest';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getActiveReviews,
  getTotalAppliedEventCount,
  replayAllEvents,
  type CollectionState,
  type EventFactory,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import { SERIALIZED_STATE_FORMAT_VERSION } from '../src/events/snapshot-format.ts';
import type { FlashEvent, KnownEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import { filterNoteIds, isNoteInShownDeck, listCategories } from '../src/study/filter-lists.ts';
import { searchNotes } from '../src/tags/browse.ts';
import { compareCodeUnits } from '../src/compare.ts';
import { replayChunked, shuffleWithSeed } from './helpers/delivery-orders.ts';

const DECK = 'deck-del';
const OTHER = 'deck-other';
const LAYOUT = 'layout:vocab-ko:recognition';
const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);

const noteId = (key: string) => deriveNoteId(DECK, key);
const cardId = (key: string) => deriveCardId(noteId(key), LAYOUT, 0);

function created(f: EventFactory, at: number, deckId = DECK, name = 'Words'): KnownEvent {
  return f.create(
    'DeckCreated',
    {
      deck_id: deckId,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: at,
    },
    at,
  );
}

function upsert(f: EventFactory, key: string, at: number, word = key, deckId = DECK): KnownEvent {
  return f.create(
    'NoteUpserted',
    {
      note_id: noteId(key),
      deck_id: deckId,
      source_key: key,
      fields: { word, meaning: `${word} meaning` },
    },
    at,
  );
}

function review(f: EventFactory, key: string, at: number): KnownEvent {
  return f.create(
    'ReviewRecorded',
    {
      review_id: `rev-${key}-${at}`,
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

const deleted = (f: EventFactory, at: number, deckId = DECK): KnownEvent =>
  f.create('DeckDeleted', { deck_id: deckId }, at);

const factory = (device: string, at = T0): EventFactory =>
  createEventFactory(device, 0, createHlcState(device, at));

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

const sorted = <T>(m: ReadonlyMap<string, T>) =>
  [...m.entries()].sort(([a], [b]) => compareCodeUnits(a, b));

/** What a user sees, the reviews the UI reads, and the hidden decks and notes. */
function view(state: CollectionState) {
  return {
    decks: sorted(state.decks),
    notes: sorted(state.notes),
    deletedDecks: sorted(state.deletedDecks),
    deletedNotes: sorted(state.deletedNotes),
    cards: sorted(state.cards),
    reviews: sorted(state.cards).map(([id]) => [id, getActiveReviews(state, id)]),
    notesByDeck: sorted(state.noteIdsByDeck).map(([id, s]) => [id, [...s].sort(compareCodeUnits)]),
  };
}

/** `events` replayed in one batch, reversed one at a time, and shuffled in pairs. */
function everyOrder(events: readonly FlashEvent[]) {
  return [
    replayAllEvents(events),
    replayChunked([...events].reverse(), 1),
    replayChunked(shuffleWithSeed(events, 7), 2),
    replayChunked(shuffleWithSeed(events, 31), 1),
  ].map(view);
}

describe('DeckDeleted', () => {
  it('hides the deck, its notes, cards and review history', () => {
    const f = factory('dev-a');
    const state = replayAllEvents([...archivedDeck(f), deleted(f, T0 + 10)]);
    expect(state.decks.has(DECK)).toBe(false);
    expect(state.notes.size).toBe(0);
    expect(state.cards.size).toBe(0);
    expect(state.noteIdsByDeck.has(DECK)).toBe(false);
    // Nothing is removed: the hidden deck and notes wait for a later move or relink.
    expect(state.deletedDecks.get(DECK)?.name).toBe('Words');
    expect([...state.deletedNotes.keys()].sort(compareCodeUnits)).toEqual(
      [noteId('a'), noteId('b')].sort(compareCodeUnits),
    );
    expect(state.fieldHlcs.has(`deck:${DECK}:deleted`)).toBe(true);
  });

  it('keeps an older event that arrives after the delete hidden', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const state = replayAllEvents([...archivedDeck(a), deleted(a, T0 + 10)]);
    applyEvents(state, [
      upsert(b, 'c', T0 + 5),
      review(b, 'b', T0 + 6),
      upsert(b, 'a', T0 + 7, 'x'),
    ]);
    expect(state.notes.size).toBe(0);
    expect(state.cards.size).toBe(0);
    expect(state.decks.has(DECK)).toBe(false);
    expect(state.deletedNotes.get(noteId('a'))?.fields['word']).toBe('x');
    expect(state.deletedNotes.has(noteId('c'))).toBe(true);
  });

  it('a note moved to another deck after the delete keeps its reviews, in any order', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    // N is in D at h1 and reviewed, D is deleted at T, N is moved to E at h3 > T.
    const events = [
      ...archivedDeck(a),
      created(a, T0 + 5, OTHER, 'Other'),
      deleted(a, T0 + 10),
      upsert(b, 'a', T0 + 20, 'a', OTHER),
    ];
    const views = everyOrder(events);
    for (const v of views) expect(v).toEqual(views[0]);
    const state = replayAllEvents(events);
    expect(state.notes.get(noteId('a'))?.deck_id).toBe(OTHER);
    expect(getActiveReviews(state, cardId('a')).map((r) => r.review_id)).toEqual([
      `rev-a-${T0 + 3}`,
    ]);
    expect(state.cards.get(cardId('a'))?.schedule.reps).toBe(1);
    // The note left behind stays hidden.
    expect(state.deletedNotes.has(noteId('b'))).toBe(true);
  });

  it('a note written into the deck after its delete, by a device that missed it, is left out of the note views', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 + 1000);
    const state = replayAllEvents([
      ...archivedDeck(a),
      created(a, T0 + 5, OTHER, 'Other'),
      upsert(a, 'live', T0 + 6, 'live', OTHER),
      deleted(a, T0 + 10),
      // Device b had not seen the delete: its note is newer than the tombstone, so replay keeps it.
      upsert(b, 'late', T0 + 1001, 'late'),
      b.create('NoteTagsAdded', { note_id: noteId('late'), tags: ['orphan'] }, T0 + 1002),
    ]);
    const late = state.notes.get(noteId('late'));
    expect(late?.deck_id).toBe(DECK);
    expect(state.decks.has(DECK)).toBe(false);
    expect(state.cardIdsByNote.get(noteId('late'))?.size ?? 0).toBe(0);
    if (!late) throw new Error('replay dropped the late note');
    expect(isNoteInShownDeck(state, late)).toBe(false);

    const ctx = { nowMs: T0 + 2000, tzOffsetMinutes: 0 };
    expect([...filterNoteIds(state, {}, ctx)]).toEqual([noteId('live')]);
    expect([...filterNoteIds(state, { deckIds: [DECK] }, ctx)]).toEqual([]);
    expect(searchNotes(state, {}, ctx, { query: 'late' }).total).toBe(0);
    expect(listCategories(state).map((c) => c.tag)).not.toContain('orphan');
  });

  it('a note moved into the deck before its delete is hidden with it', () => {
    const a = factory('dev-a');
    const events = [
      ...archivedDeck(a),
      created(a, T0 + 5, OTHER, 'Other'),
      upsert(a, 'c', T0 + 6, 'c', OTHER),
      upsert(a, 'c', T0 + 7, 'c', DECK),
      deleted(a, T0 + 10),
    ];
    const views = everyOrder(events);
    for (const v of views) expect(v).toEqual(views[0]);
    expect(replayAllEvents(events).deletedNotes.has(noteId('c'))).toBe(true);
  });

  it('a later create makes a fresh deck: archived reads false, old reviews stay out', () => {
    const f = factory('dev-a');
    const state = replayAllEvents([
      ...archivedDeck(f),
      deleted(f, T0 + 10),
      created(f, T0 + 20, DECK, 'Words again'),
      upsert(f, 'a', T0 + 21, 'fresh'),
    ]);
    const deck = state.decks.get(DECK);
    expect(deck?.name).toBe('Words again');
    expect(deck?.archived).toBe(false);
    expect(deck?.created_at).toBe(T0);
    expect([...state.notes.values()].map((n) => n.fields)).toEqual([
      { word: 'fresh', meaning: 'fresh meaning' },
    ]);
    expect(state.deletedNotes.has(noteId('b'))).toBe(true);
    expect(getActiveReviews(state, cardId('a'))).toEqual([]);
    expect(state.cards.get(cardId('a'))?.schedule.reps).toBe(0);
  });

  it('a newer delete hides a deck recreated after an older one, in any order', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const events = [
      ...archivedDeck(a),
      deleted(a, T0 + 10),
      created(b, T0 + 20),
      upsert(b, 'a', T0 + 21),
      review(b, 'a', T0 + 22),
      deleted(b, T0 + 30),
    ];
    const views = everyOrder(events);
    for (const v of views) expect(v).toEqual(views[0]);
    expect(views[0]?.decks).toEqual([]);
    expect(views[0]?.notes).toEqual([]);
  });

  it('a delete of a deck it never saw hides the deck once it arrives', () => {
    const a = factory('dev-a');
    const deck = archivedDeck(a);
    const del = deleted(a, T0 + 10);
    const state = createEmptyState();
    applyEvents(state, [del]);
    applyEvents(state, deck);
    expect(state.decks.size).toBe(0);
    expect(state.notes.size).toBe(0);
    expect(state.cards.size).toBe(0);
  });

  it('matches between the Worker patch and a direct replay, both ways', () => {
    const a = factory('dev-a');
    const before = [...archivedDeck(a), created(a, T0 + 5, OTHER, 'Other')];
    const del = deleted(a, T0 + 10);
    const move = upsert(a, 'a', T0 + 20, 'a', OTHER);
    const worker = replayAllEvents(before);
    const main = replayAllEvents(before);
    // The patch is what crosses the Worker boundary: it must survive structured cloning.
    mergeStatePatch(main, structuredClone(computeStatePatch(worker, [del])));
    expect(view(main)).toEqual(view(replayAllEvents([...before, del])));
    mergeStatePatch(main, structuredClone(computeStatePatch(worker, [move])));
    expect(view(main)).toEqual(view(replayAllEvents([...before, del, move])));
    expect(main.notes.has(noteId('a'))).toBe(true);
  });

  it('round-trips the hidden decks and notes through a snapshot', () => {
    const a = factory('dev-a');
    const state = replayAllEvents([
      ...archivedDeck(a),
      created(a, T0 + 5, OTHER, 'Other'),
      deleted(a, T0 + 10),
    ]);
    const serialized = serializeCollectionState(state);
    expect(serialized.formatVersion).toBe(SERIALIZED_STATE_FORMAT_VERSION);
    expect(serialized.deletedDecks?.map((d) => d.id)).toEqual([DECK]);
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    expect(view(hydrated)).toEqual(view(state));
    const b = factory('dev-b', T0 - 1000);
    applyEvents(hydrated, [upsert(b, 'z', T0 + 6), upsert(b, 'a', T0 + 20, 'a', OTHER)]);
    expect([...hydrated.notes.keys()]).toEqual([noteId('a')]);
    expect(hydrated.cards.get(cardId('a'))?.schedule.reps).toBe(1);
  });
});

describe('DeckDeleted, version 5 snapshot upgrade', () => {
  it('applies a delete an older build kept as unknown, over the events it applied after it', () => {
    const a = factory('dev-a');
    const b = factory('dev-b', T0 - 1000);
    const before = [...archivedDeck(a), created(a, T0 + 5, OTHER, 'Other')];
    const del = deleted(a, T0 + 10);
    // Older events the old build applied after the delete it did not know, and a move after it.
    const later = [
      upsert(b, 'c', T0 + 6),
      review(b, 'b', T0 + 7),
      upsert(b, 'a', T0 + 20, 'a', OTHER),
    ];
    const old = replayAllEvents(before);
    old.unknownEvents.push(del);
    applyEvents(old, later);
    const watermarks = { 'dev-a': a.getSeq(), 'dev-b': b.getSeq() };
    const serialized = { ...serializeCollectionState(old, watermarks), formatVersion: 5 };
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    expect(view(hydrated)).toEqual(view(replayAllEvents([...before, del, ...later])));
    expect(hydrated.unknownEvents).toEqual([]);
    expect(hydrated.notes.get(noteId('a'))?.deck_id).toBe(OTHER);
    // The delete is compacted into the snapshot: delivering it again changes nothing.
    const count = hydrated.snapshotEventCount + hydrated.appliedEventIds.size;
    applyEvents(hydrated, [del]);
    expect(hydrated.snapshotEventCount + hydrated.appliedEventIds.size).toBe(count);
  });

  it('keeps the count when a delete held in unknownEvents is also seeded from seenEvents', () => {
    const a = factory('dev-a');
    const before = [...archivedDeck(a), created(a, T0 + 5, OTHER, 'Other')];
    const del = deleted(a, T0 + 10);
    const old = replayAllEvents(before);
    old.unknownEvents.push(del);
    const serialized = {
      ...serializeCollectionState(old, { 'dev-a': a.getSeq() }),
      formatVersion: 5,
      seenEvents: [[del.id, del.device, del.seq]] as [string, string, number][],
    };
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    expect(getTotalAppliedEventCount(hydrated)).toBe(serialized.totalEvents);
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
    const relink = [...link(T0 + 100), review(a, 'b', T0 + 110)];
    const state = replayAllEvents(before);
    applyEvents(state, relink);
    const deck = state.decks.get(DECK);
    expect(deck?.source).toEqual(source);
    expect(deck?.archived).toBe(false);
    expect(state.notes.size).toBe(2);
    expect(state.cards.size).toBe(2);
    expect(getActiveReviews(state, cardId('a'))).toEqual([]);
    expect(getActiveReviews(state, cardId('b')).map((r) => r.review_id)).toEqual([
      `rev-b-${T0 + 110}`,
    ]);
    // A device that missed all of it and gets the events in any order agrees.
    const views = everyOrder([...before, ...relink]);
    for (const v of views) expect(v).toEqual(view(state));
  });
});
