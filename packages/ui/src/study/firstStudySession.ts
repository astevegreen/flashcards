import type { CollectionState } from '@flash/core';

const decided = new WeakMap<object, boolean>();

/**
 * Whether this app session is the device's very first study session: the collection held no
 * review when Study first showed cards in it. Decided once per session (per `platform.storage`,
 * like `state/sessionAsks.ts`), so rating cards keeps it the first session until the app restarts.
 * On that session the swipe guide comes before the sync prompt (owner, 9 Dec 2026).
 */
export function isFirstStudySession(key: object, state: CollectionState): boolean {
  let first = decided.get(key);
  if (first === undefined) {
    first = !state.reviewsByCard.hasAtLeast(1);
    decided.set(key, first);
  }
  return first;
}
