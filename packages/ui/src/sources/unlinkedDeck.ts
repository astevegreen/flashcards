import type { CollectionState, Deck } from '@flash/core';

/**
 * Whether a deck's linked source was unlinked and the deck kept: its source register
 * (`deck:<id>:source`, written by `SourceLinked` and `SourceUnlinked` alike) holds a write, yet the
 * deck has no source now. A deck that was never linked has no such write. Archived decks are not
 * flagged; the Decks screen shows them apart.
 */
export function wasSourceUnlinked(state: CollectionState, deck: Deck): boolean {
  return (
    !deck.archived && deck.source === undefined && state.fieldHlcs.has(`deck:${deck.id}:source`)
  );
}
