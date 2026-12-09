import type { CollectionState } from '@flash/core';

const decided = new WeakMap<object, boolean>();

function hasAnyReview(state: CollectionState): boolean {
  for (const reviews of state.reviewsByCard.values()) if (reviews.length > 0) return true;
  return false;
}

/**
 * Whether this app session is the device's very first study session: the collection held no
 * review when Study first showed cards in it. Decided once per session (per `platform.storage`,
 * like `state/sessionAsks.ts`), so rating cards keeps it the first session until the app restarts.
 * On that session the swipe guide comes before the sync prompt (owner, 9 Dec 2026).
 */
export function isFirstStudySession(key: object, state: CollectionState): boolean {
  let first = decided.get(key);
  if (first === undefined) {
    first = !hasAnyReview(state);
    decided.set(key, first);
  }
  return first;
}
