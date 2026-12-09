import type { CollectionState } from '../events/replay.ts';
import {
  buildStudyQueue,
  prepareQueueInputs,
  type StudyQueueOptions,
  type StudyQueueResult,
} from './queue.ts';

/**
 * One study queue per deck id, each equal to `buildStudyQueue(state, { ...options, deckId })`
 * (the Library's per-deck counts). The suspended set, today's activity and the filter are
 * computed once, and each deck walks only its own cards (`cardIdsByDeck`).
 *
 * A module of its own so it ships with the Library, not in the initial study-screen chunk that
 * `queue.ts` belongs to (`apps/web/vite.config.ts`).
 */
export function buildStudyQueuesByDeck(
  state: CollectionState,
  deckIds: Iterable<string>,
  options: Omit<StudyQueueOptions, 'deckId'>,
): Map<string, StudyQueueResult> {
  const shared = prepareQueueInputs(state, options);
  const out = new Map<string, StudyQueueResult>();
  for (const deckId of deckIds) {
    if (!out.has(deckId)) out.set(deckId, buildStudyQueue(state, { ...options, deckId }, shared));
  }
  return out;
}
