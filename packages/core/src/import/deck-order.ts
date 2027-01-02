import type { Note } from '../model/types.ts';

/**
 * The `created_order` an import counts its rows from, so that the words it adds are studied after
 * every word the deck already has (archived ones too, which can be restored). 0 for an empty deck.
 */
export function nextCreatedOrder(notes: Iterable<Note>, deckId: string): number {
  let next = 0;
  for (const note of notes) {
    if (note.deck_id === deckId && note.created_order >= next) next = note.created_order + 1;
  }
  return next;
}
