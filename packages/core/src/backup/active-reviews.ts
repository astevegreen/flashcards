import {
  getVariantsForNoteLayout,
  isReviewActive,
  type CollectionState,
} from '../events/replay.ts';
import { deriveCardId } from '../ids.ts';
import type { ReviewRecord } from '../model/types.ts';

/**
 * The deck each card's reviews count under: the card's deck, or, for a card of a note a
 * `DeckDeleted` hides (which has no card), that note's deck.
 */
export function reviewDeckOf(state: CollectionState): (cardId: string) => string {
  const hidden = new Map<string, string>();
  for (const note of state.deletedNotes.values()) {
    for (const layout of state.layouts.values()) {
      for (const variant of getVariantsForNoteLayout(note, layout)) {
        hidden.set(deriveCardId(note.id, layout.id, variant), note.deck_id);
      }
    }
  }
  return (cardId) => state.cards.get(cardId)?.deck_id ?? hidden.get(cardId) ?? '';
}

/**
 * True for a review the collection shows (`isReviewActive`): not undone, and not older than the
 * tombstone of its card's deck, hidden decks' notes included.
 */
export function activeReviewTest(state: CollectionState): (review: ReviewRecord) => boolean {
  const deckOf = reviewDeckOf(state);
  return (review) => isReviewActive(state, review, deckOf(review.card_id));
}
