import { FLASH_NAMESPACE_UUID, uuidv5 } from '../ids.ts';
import type { SourceRef } from '../model/types.ts';

/** The `package_id` prefix every seeded starter deck records in its source. */
export const STARTER_PACKAGE_ID_PREFIX = 'flash-starter:';

/**
 * Slugs of the built-in sample decks (`../samples/decks.ts`; a test keeps the two lists equal).
 * Kept here so the licence gate can name the sample decks without loading their notes.
 */
export const SAMPLE_DECK_SLUGS: readonly string[] = [
  'sample-ko-vocab',
  'sample-ja-vocab',
  'sample-zh-vocab',
  'sample-en-vocab',
  'sample-ja-cloze',
];

/**
 * The deck ids the sample decks always get (`sampleDeckId`). Sample decks are native decks with no
 * source marker, so they are known by id.
 */
const SAMPLE_DECK_IDS: ReadonlySet<string> = new Set(
  SAMPLE_DECK_SLUGS.map((slug) => uuidv5(FLASH_NAMESPACE_UUID, slug)),
);

/** Whether a deck is one of the built-in sample decks (by its fixed id). */
export function isSampleDeck(deck: { id?: string }): boolean {
  return deck.id !== undefined && SAMPLE_DECK_IDS.has(deck.id);
}

/**
 * Whether a deck came with the app rather than from the learner, so it doesn't use up the free
 * deck (owner, 9 Dec 2026): it was seeded from the starter catalog (its source still records a
 * starter `package_id`, `buildStarterDeckEvents`), or it is a built-in sample deck (by id: "Load
 * Sample Decks", and the onboarding deck of a language with no starter deck). Editing the deck's
 * notes, name or settings keeps the marker; relinking a starter deck to another source replaces its
 * source and so drops it. Kept apart from `./index.ts` so the licence gate can read it without the
 * catalog. The starter-deck upgrade reads only the `package_id`, so it never touches sample decks.
 */
export function isStarterDeck(deck: {
  id?: string;
  source?: Pick<SourceRef, 'package_id'>;
}): boolean {
  return (
    deck.source?.package_id?.startsWith(STARTER_PACKAGE_ID_PREFIX) === true || isSampleDeck(deck)
  );
}
