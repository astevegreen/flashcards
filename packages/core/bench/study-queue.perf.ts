import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  type CollectionState,
} from '../src/events/replay.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';
import { buildStudyQueue } from '../src/study/queue.ts';
import { buildStudyQueuesByDeck } from '../src/study/queues-by-deck.ts';
import { buildLargeCollection, NOW } from '../tests/helpers/large-collection.ts';
import { medianMs } from './median.ts';

/** P2 timings on 20k cards (target: one build well under a 16 ms frame). */
const CARDS = 20_000;

describe('buildStudyQueue, 20k cards (P2)', () => {
  for (const [label, dueToday] of [
    ['1,000 due', 1000],
    ['every card due', CARDS],
  ] as const) {
    it(label, () => {
      const { state } = buildLargeCollection(CARDS, dueToday);
      const ms = medianMs(() => buildStudyQueue(state, { nowMs: NOW, tzOffsetMinutes: 0 }));
      console.info(`[P2] buildStudyQueue, ${CARDS} cards, ${label}: median ${ms.toFixed(2)} ms`);
      expect(ms).toBeGreaterThan(0);
    });
  }
});

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1, 10);
const MIX_NOW = T0 + 12 * DAY;

/**
 * The study screen's per-rating rebuild on a mixed collection: `decks` decks, 60% of the cards
 * reviewed (five reviews each over five days), 40% still new, so the new-card sort and the
 * suspended set both matter. Replayed from events, as the app builds it.
 */
function buildMixedCollection(cards: number, decks: number): CollectionState {
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: FlashEvent[] = [];
  const cardIds: string[] = [];
  const perDeck = cards / decks;
  for (let d = 0; d < decks; d++) {
    const deckId = `deck-${d}`;
    events.push(
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: `D${d}`,
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
    );
    for (let i = 0; i < perDeck; i++) {
      const noteId = deriveNoteId(deckId, `n${i}`);
      cardIds.push(deriveCardId(noteId, 'layout:vocab-ko:recognition', 0));
      const fields = { word: `w${i}`, meaning: `m ${i}`, example: `e ${i}` };
      events.push(
        factory.create(
          'NoteUpserted',
          { note_id: noteId, deck_id: deckId, source_key: `n${i}`, fields, tags: ['t'] },
          T0,
        ),
      );
    }
  }
  for (let r = 0; r < 5; r++) {
    const at = T0 + (r + 1) * DAY;
    cardIds.forEach((cardId, i) => {
      if (i % 5 < 2) return;
      events.push(
        factory.create(
          'ReviewRecorded',
          {
            review_id: `r${r}-${i}`,
            card_id: cardId,
            rating: (((i + r) % 4) + 1) as ReviewRating,
            reviewed_at: at + i,
            tz_offset: 0,
            duration_ms: 1000,
            answer_mode: 'flip',
            fsrs_params_version: 0,
            resulting_due_at: at,
          },
          at + i,
        ),
      );
    });
  }
  return applyEvents(createEmptyState(), events);
}

describe('study queue on a mixed collection (P2 per rating, Library)', () => {
  for (const cards of [5_000, 20_000]) {
    it(`${cards} cards`, () => {
      const options = { nowMs: MIX_NOW, tzOffsetMinutes: 0 };
      const state = buildMixedCollection(cards, 5);
      const all = medianMs(() => buildStudyQueue(state, options));
      const one = medianMs(() => buildStudyQueue(state, { ...options, deckId: 'deck-0' }));
      console.info(
        `[P2] buildStudyQueue, ${cards} cards, 5 decks: all ${all.toFixed(2)} ms, one deck ${one.toFixed(2)} ms`,
      );
      const library = buildMixedCollection(cards, 50);
      const deckIds = [...library.decks.keys()];
      const perDeck = medianMs(() => {
        for (const deckId of deckIds) buildStudyQueue(library, { ...options, deckId });
      }, 5);
      const byDeck = medianMs(() => buildStudyQueuesByDeck(library, deckIds, options), 5);
      console.info(
        `[P2] Library, ${cards} cards, 50 decks: per-deck builds ${perDeck.toFixed(2)} ms, buildStudyQueuesByDeck ${byDeck.toFixed(2)} ms`,
      );
      expect(all).toBeGreaterThan(0);
      expect(byDeck).toBeGreaterThan(0);
    });
  }
});
