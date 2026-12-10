import type { SourceRef } from '../model/types.ts';

/** The `package_id` prefix every seeded starter deck records in its source. */
export const STARTER_PACKAGE_ID_PREFIX = 'flash-starter:';

/**
 * Whether a deck was seeded from the starter catalog: its source still records a starter
 * `package_id` (`buildStarterDeckEvents`). Editing the deck's notes, name or settings keeps the
 * marker; relinking the deck to another source replaces its source and so drops it. Kept apart
 * from `./index.ts` so the licence gate can read it without the catalog.
 */
export function isStarterDeck(deck: { source?: Pick<SourceRef, 'package_id'> }): boolean {
  return deck.source?.package_id?.startsWith(STARTER_PACKAGE_ID_PREFIX) === true;
}
