// @vitest-environment happy-dom
// A device clock that ran fast and was then corrected leaves cards whose last review is still
// ahead of now. Review ahead shows such a card, and its rating buttons preview from that schedule.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  getActiveReviews,
} from '@flash/core';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { setStudyFilter } from '../src/study/filterStore.ts';
import { createReviewAheadSession } from '../src/study/studySessions.ts';
import { flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const NOW = Date.UTC(2026, 4, 1, 9);
const DAY = 86_400_000;
const DECK = 'deck-clock-behind';
const NOTE = deriveNoteId(DECK, 'n0');
const CARD = deriveCardId(NOTE, 'layout:vocab-ko:recognition', 0);

let mounted: Mounted | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  setStudyFilter(undefined);
  mounted = await teardownMounted(mounted);
  vi.useRealTimers();
});

it('shows and rates a card last reviewed on a later day than the clock says', async () => {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', NOW - DAY));
  const fast = NOW + 2 * DAY;
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: [
      f.create(
        'DeckCreated',
        {
          deck_id: DECK,
          name: 'Clock',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: NOW - DAY,
        },
        NOW - DAY,
      ),
      f.create(
        'NoteUpserted',
        {
          note_id: NOTE,
          deck_id: DECK,
          source_key: 'n0',
          fields: { word: '사과', meaning: 'apple' },
        },
        NOW - DAY,
      ),
      f.create(
        'ReviewRecorded',
        {
          review_id: 'fast-clock',
          card_id: CARD,
          rating: 4,
          reviewed_at: fast,
          tz_offset: 0,
          duration_ms: 1000,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: fast,
        },
        fast,
      ),
    ],
  });
  const m = mounted;
  await act(async () => {
    m.app().setActiveDeckId(DECK);
    setStudyFilter({
      filter: {},
      label: 'Review ahead 30d',
      scope: { deckId: DECK },
      session: createReviewAheadSession({}, 30),
    });
  });
  await flush();

  const press = async (id: string) => {
    const el = byTestId(m, id);
    if (!el) throw new Error(`no ${id}`);
    await click(el);
    await flush();
  };
  await press('reveal-button');
  await press('rate-good');

  // The review keeps its real time, so replay puts it before the fast-clock one.
  const { state } = m.app();
  expect(getActiveReviews(state, CARD).map((r) => r.reviewed_at)).toEqual([NOW, fast]);
  expect(state.cards.get(CARD)?.schedule).toMatchObject({ reps: 2, last_review: fast });
});
