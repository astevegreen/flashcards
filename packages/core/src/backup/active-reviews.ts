import {
  getVariantsForNoteLayout,
  isReviewActive,
  type CollectionState,
} from '../events/replay.ts';
import { deriveCardId } from '../ids.ts';
import type { Layout, Note, ReviewRecord } from '../model/types.ts';

/**
 * Cloze numbers tried beyond a note's current ones, so a review of a variant removed from the
 * text (whose card is gone) still finds its note. A higher removed number is not found.
 */
export const CLOZE_VARIANTS_PROBED = 20;

/** The note's card variants for `layout`: its current ones, and for cloze 1..20 as well. */
function probedVariants(note: Note, layout: Layout): Set<number> {
  const variants = new Set(getVariantsForNoteLayout(note, layout));
  if (layout.answer_mode === 'cloze') {
    for (let n = 1; n <= CLOZE_VARIANTS_PROBED; n++) variants.add(n);
  }
  return variants;
}

/**
 * The deck each card's reviews count under: the card's deck, or, for a card the collection does
 * not hold, its note's deck when that deck has a tombstone. That covers the notes a `DeckDeleted`
 * hides, a note another device wrote into a deleted deck before the delete reached it (kept, but
 * without cards), and removed cloze variants or layouts in either. A card of a deck with no
 * tombstone gets `''`, which `isReviewActive` reads the same as its deck.
 *
 * `alsoTombstonedIn` is a second state whose tombstones count too: a restore tests a backup's
 * reviews against the current collection, where a deck the backup still has may be deleted, and
 * there `''` would miss that delete for a review of a removed variant.
 */
export function reviewDeckOf(
  state: CollectionState,
  alsoTombstonedIn?: CollectionState,
): (cardId: string) => string {
  const byCard = new Map<string, string>();
  const tombstoned = (deckId: string) =>
    state.fieldHlcs.has(`deck:${deckId}:deleted`) ||
    (alsoTombstonedIn?.fieldHlcs.has(`deck:${deckId}:deleted`) ?? false);
  for (const notes of [state.notes, state.deletedNotes]) {
    for (const note of notes.values()) {
      if (!tombstoned(note.deck_id)) continue;
      for (const layout of state.layouts.values()) {
        for (const variant of probedVariants(note, layout)) {
          byCard.set(deriveCardId(note.id, layout.id, variant), note.deck_id);
        }
      }
    }
  }
  return (cardId) => state.cards.get(cardId)?.deck_id ?? byCard.get(cardId) ?? '';
}

/**
 * True for a review the collection shows (`isReviewActive`): not undone, and not older than the
 * tombstone of its card's deck, hidden decks' notes included.
 */
export function activeReviewTest(state: CollectionState): (review: ReviewRecord) => boolean {
  const deckOf = reviewDeckOf(state);
  return (review) => isReviewActive(state, review, deckOf(review.card_id));
}
