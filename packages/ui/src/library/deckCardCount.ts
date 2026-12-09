import {
  getEnabledLayoutsForDeck,
  getVariantsForNoteLayout,
  type CollectionState,
  type Deck,
} from '@flash/core';

/**
 * How many cards the deck's notes make with its enabled layouts. An archived deck keeps no cards
 * in the state, so the count is derived from its notes, as replay would on restore.
 */
export function deckCardCount(state: CollectionState, deck: Deck): number {
  const layouts = getEnabledLayoutsForDeck(state, deck);
  let count = 0;
  for (const noteId of state.noteIdsByDeck.get(deck.id) ?? []) {
    const note = state.notes.get(noteId);
    if (!note || note.archived || note.deck_id !== deck.id) continue;
    for (const layout of layouts) count += getVariantsForNoteLayout(note, layout).length;
  }
  return count;
}
