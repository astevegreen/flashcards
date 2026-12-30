import {
  buildPracticeQueue,
  buildStudyQueue,
  type CardFilter,
  type CollectionState,
  type StudyMethod,
} from '@flash/core';
import { setStudyFilter, type ActiveStudyFilter } from '../study/filterStore.ts';
import { startPractice } from '../study/studyOptionsActions.ts';
import type { SessionDeps } from '../study/studySessions.ts';
import type { LocalClock } from '../state/useNow.ts';

/** What the map can study: a topic's cards, or (without a filter of its own) the whole deck. */
export interface StudyTarget {
  deckId: string;
  label: string;
  /** Omitted = the whole deck, studied as Decks › Study does. */
  filter?: CardFilter | undefined;
}

/**
 * - `ready`: the schedule has this many cards today.
 * - `practice`: it has none (not due, or the daily limits are spent), but this many can be practised.
 * - `done`: not even that, because the other direction of every word was answered today.
 */
export type TopicReadiness = { kind: 'ready' | 'practice'; cards: number } | { kind: 'done' };

const filterOf = (target: StudyTarget): CardFilter => target.filter ?? { deckIds: [target.deckId] };

/** What Study would show for `target` right now, so its button never opens an empty screen. */
export function topicReadiness(
  state: CollectionState,
  target: StudyTarget,
  { nowMs, tzOffsetMinutes }: LocalClock,
): TopicReadiness {
  const filter = filterOf(target);
  const ready = buildStudyQueue(state, { filter, nowMs, tzOffsetMinutes }).queue.length;
  if (ready > 0) return { kind: 'ready', cards: ready };
  // No answer carries this session id, so this is the queue a new practice round starts with.
  const cards = buildPracticeQueue(state, { filter, sessionId: '', nowMs, tzOffsetMinutes }).queue
    .length;
  return cards > 0 ? { kind: 'practice', cards } : { kind: 'done' };
}

/** Bound to the deck the map then opens in Study: a filter started under another one is dropped. */
function studyFilterFor(target: StudyTarget): ActiveStudyFilter | undefined {
  if (!target.filter) return undefined;
  return { label: target.label, filter: target.filter, scope: { deckId: target.deckId } };
}

/**
 * Sets up Study for `target`'s scheduled cards. The caller then opens Study on its deck. Study
 * starts a practice round by itself on an unfiltered deck when `defaultMethod` is Practice, so the
 * deck then gets a filter too: the sheet promised its scheduled cards.
 */
export function prepareStudy(target: StudyTarget, defaultMethod: StudyMethod = 'schedule'): void {
  const wholeDeck = defaultMethod === 'practice' ? filterOf(target) : undefined;
  setStudyFilter(studyFilterFor({ ...target, filter: target.filter ?? wholeDeck }));
}

/** Sets up a practice round over `target`, weakest cards first; answers leave the schedule alone. */
export function preparePractice(target: StudyTarget, deps: SessionDeps): void {
  startPractice(
    {
      deps,
      deckId: target.deckId,
      studyFilter: studyFilterFor(target),
      scheduleOrder: 'hardest',
    },
    'hardest',
    false,
  );
}
