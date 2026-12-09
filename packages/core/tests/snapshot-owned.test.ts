import { describe, expect, it } from 'vitest';
import { applyEvents, createEventFactory, replayAllEvents } from '../src/events/replay.ts';
import {
  deserializeCollectionState,
  serializeCollectionState,
  type SerializedCollectionState,
} from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';

const t0 = Date.UTC(2026, 10, 25, 9, 0, 0);

/** One deck, one tagged note and a reviewed card, serialized. */
function snapshot(): SerializedCollectionState {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
  const noteId = deriveNoteId('d1', 'k1');
  const events: FlashEvent[] = [
    f.create(
      'DeckCreated',
      {
        deck_id: 'd1',
        name: 'Korean',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
      },
      t0,
    ),
    f.create(
      'NoteUpserted',
      { note_id: noteId, deck_id: 'd1', source_key: 'k1', fields: { word: '학교' }, tags: ['a'] },
      t0 + 1,
    ),
  ];
  const state = replayAllEvents(events);
  const cardId = [...state.cards.keys()][0] ?? '';
  applyEvents(state, [
    f.create(
      'ReviewRecorded',
      {
        review_id: 'r1',
        card_id: cardId,
        rating: 3,
        reviewed_at: t0 + 2,
        tz_offset: 0,
        duration_ms: 1000,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: t0 + 86_400_000,
      },
      t0 + 2,
    ),
  ]);
  return serializeCollectionState(state, { 'dev-a': 3 });
}

/** Changes every part hydration would otherwise share: note, card, review list and record. */
function mutate(state: ReturnType<typeof deserializeCollectionState>): void {
  for (const note of state.notes.values()) {
    note.fields['word'] = 'changed';
    note.tags.push('changed');
    note.provenance.reviewed = false;
  }
  for (const card of state.cards.values()) {
    card.schedule.reps += 10;
    card.deck_id = 'elsewhere';
  }
  for (const list of state.reviewsByCard.values()) {
    const first = list[0];
    if (first) first.rating = 1;
    list.length = 0;
  }
}

describe('deserializeCollectionState owned option (perf plan item 7)', () => {
  it('copies by default, so one object can hydrate twice', () => {
    const shared = snapshot();
    const original = JSON.stringify(shared);

    mutate(deserializeCollectionState(shared));

    expect(JSON.stringify(shared)).toBe(original);
    expect(JSON.stringify(serializeCollectionState(deserializeCollectionState(shared)))).toBe(
      original,
    );
  });

  it('owned hydrates to the same state, taking the notes, cards and reviews as they are', () => {
    const copied = deserializeCollectionState(snapshot());
    const read = snapshot();
    const owned = deserializeCollectionState(read, { owned: true });

    expect(JSON.stringify(serializeCollectionState(owned))).toBe(
      JSON.stringify(serializeCollectionState(copied)),
    );
    const [note] = read.notes;
    const [card] = read.cards;
    expect(note && owned.notes.get(note.id)).toBe(note);
    expect(card && owned.cards.get(card.id)).toBe(card);
    expect(card && owned.reviewsByCard.get(card.id)).toBe(card && read.reviewsByCard[card.id]);
  });
});
