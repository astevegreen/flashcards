import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  uuidv7,
} from '@flash/core';
import {
  deserializeCollectionState,
  isFullyPackedSnapshot,
  serializeCollectionState,
  serializeLocalSnapshot,
} from '@flash/core/snapshot';
import { snapshotFromJson, snapshotToJson } from '../src/storage/snapshot-json.ts';

const T0 = 1_760_000_000_000;

describe('Capacitor snapshotToJson / snapshotFromJson (format 8)', () => {
  it('round-trips a format 8 fully packed snapshot with typed arrays over base64 JSON', () => {
    const factory = createEventFactory('cap-a', 0, createHlcState('cap-a', T0));
    const deckId = 'deck-cap';
    const noteId = deriveNoteId(deckId, 'k1');
    const cardId = deriveCardId(noteId, 'layout:vocab-ko:recognition', 0);
    const state = applyEvents(createEmptyState(), [
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: 'Korean',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId,
          deck_id: deckId,
          source_key: 'k1',
          fields: { word: '바다', meaning: 'sea' },
          tags: ['nature'],
        },
        T0 + 1,
      ),
      factory.create(
        'ReviewRecorded',
        {
          review_id: uuidv7(T0 + 2),
          card_id: cardId,
          rating: 3,
          reviewed_at: T0 + 2,
          tz_offset: 540,
          duration_ms: 1200,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: T0 + 86_400_000,
        },
        T0 + 2,
      ),
    ]);

    const packed = serializeLocalSnapshot(state, { 'cap-a': 3 });
    const json = snapshotToJson(packed);
    const restored = snapshotFromJson(json);
    expect(isFullyPackedSnapshot(restored)).toBe(true);
    expect(serializeCollectionState(deserializeCollectionState(restored), { 'cap-a': 3 })).toEqual(
      serializeCollectionState(state, { 'cap-a': 3 }),
    );

    // Corrupted card or fieldHlc columns fail fast on decode.
    const parsed = JSON.parse(json) as {
      packedCards: { columns: Record<string, unknown> };
      packedFieldHlcs: { columns: Record<string, unknown> };
    };
    const badCards = structuredClone(parsed);
    badCards.packedCards.columns.flags = 123;
    expect(() => snapshotFromJson(JSON.stringify(badCards))).toThrow(/card column flags/);

    const badHlcs = structuredClone(parsed);
    badHlcs.packedFieldHlcs.columns.hlcIdx = '';
    expect(() => snapshotFromJson(JSON.stringify(badHlcs))).toThrow(/fieldHlcs are not whole/);
  });
});
