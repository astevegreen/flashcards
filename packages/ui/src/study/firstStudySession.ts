import type { CollectionState } from '@flash/core';

const decided = new WeakMap<object, boolean>();

/**
 * Pure read of whether this app session is the device's very first study session: the collection
 * held no review when Study first showed cards in it. Does not mutate `decided` during render
 * (#277); call `commitFirstStudySession` inside an effect to latch the decision for the session.
 */
export function peekFirstStudySession(key: object, state: CollectionState): boolean {
  const saved = decided.get(key);
  if (saved !== undefined) return saved;
  return !state.reviewsByCard.hasAtLeast(1);
}

/** Latches the first-study-session decision for `key` once per app session (effect-only). */
export function commitFirstStudySession(key: object, first: boolean): void {
  if (!decided.has(key)) {
    decided.set(key, first);
  }
}

/**
 * Convenience helper for non-render callers and tests: reads and latches in one call.
 */
export function isFirstStudySession(key: object, state: CollectionState): boolean {
  const first = peekFirstStudySession(key, state);
  commitFirstStudySession(key, first);
  return first;
}
