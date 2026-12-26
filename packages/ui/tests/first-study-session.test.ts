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
  commitFirstStudySession,
  isFirstStudySession,
  peekFirstStudySession,
} from '../src/study/firstStudySession.ts';

const T0 = 1_760_000_000_000;

function makeReviewedState() {
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const noteId = deriveNoteId('d1', 'n1');
  const cardId = deriveCardId(noteId, 'layout:vocab-ko:recognition', 0);
  return applyEvents(createEmptyState(), [
    factory.create(
      'DeckCreated',
      {
        deck_id: 'd1',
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
        deck_id: 'd1',
        source_key: 'n1',
        fields: { word: '하늘', meaning: 'sky' },
        tags: [],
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
        tz_offset: 0,
        duration_ms: 800,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: T0 + 86_400_000,
      },
      T0 + 2,
    ),
  ]);
}

describe('firstStudySession (#277)', () => {
  it('peekFirstStudySession is pure and does not latch until commitFirstStudySession runs', () => {
    const key = {};
    const empty = createEmptyState();
    const reviewed = makeReviewedState();

    expect(peekFirstStudySession(key, empty)).toBe(true);
    // Because peek did not write to the WeakMap during render, a reviewed state still reads false.
    expect(peekFirstStudySession(key, reviewed)).toBe(false);

    // Once committed in an effect, the decision stays latched for the session even after rating.
    commitFirstStudySession(key, true);
    expect(peekFirstStudySession(key, reviewed)).toBe(true);
    // A second commit cannot overwrite the latched session decision.
    commitFirstStudySession(key, false);
    expect(peekFirstStudySession(key, reviewed)).toBe(true);
  });

  it('isFirstStudySession latches on first call', () => {
    const key = {};
    expect(isFirstStudySession(key, createEmptyState())).toBe(true);
    expect(isFirstStudySession(key, makeReviewedState())).toBe(true);
  });
});
