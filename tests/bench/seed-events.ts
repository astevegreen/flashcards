import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  type FlashEvent,
  type ReviewRating,
} from '../../packages/core/src/index.ts';

const DECKS = 5;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1, 10);

/**
 * The collection the browser bench seeds: 5 decks, `cards` cards over them, `reviewsPerCard`
 * reviews per card a day apart, written by another device (`bench-seed`) so the app's own device
 * meta stays untouched. The same shape as `packages/platform-web/bench/boot.perf.ts`.
 */
export function buildBenchEvents(cards: number, reviewsPerCard: number): FlashEvent[] {
  const factory = createEventFactory('bench-seed', 0, createHlcState('bench-seed', T0));
  const events: FlashEvent[] = [];
  const cardIds: string[] = [];
  const perDeck = Math.ceil(cards / DECKS);
  for (let d = 0; d < DECKS; d++) {
    const deckId = `deck-bench-${d}`;
    const payload = {
      deck_id: deckId,
      name: `Bench ${d}`,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: T0,
    };
    events.push(factory.create('DeckCreated', payload, T0));
    for (let i = 0; i < perDeck && cardIds.length < cards; i++) {
      const noteId = deriveNoteId(deckId, `n${i}`);
      cardIds.push(deriveCardId(noteId, 'layout:vocab-ko:recognition', 0));
      const note = {
        note_id: noteId,
        deck_id: deckId,
        source_key: `n${i}`,
        fields: { word: `w${d}-${i}`, meaning: `meaning ${d}-${i}` },
        tags: [],
      };
      events.push(factory.create('NoteUpserted', note, T0));
    }
  }
  for (let r = 0; r < reviewsPerCard; r++) {
    const at = T0 + (r + 1) * DAY;
    cardIds.forEach((cardId, i) => {
      const review = {
        review_id: deriveCardId(cardId, 'review', r),
        card_id: cardId,
        rating: (((i + r) % 4) + 1) as ReviewRating,
        reviewed_at: at + i,
        tz_offset: 0,
        duration_ms: 1000,
        answer_mode: 'flip' as const,
        fsrs_params_version: 0,
        resulting_due_at: at,
      };
      events.push(factory.create('ReviewRecorded', review, at + i));
    });
  }
  return events;
}
