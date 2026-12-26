import type { ReviewRating } from '@flash/core';

interface SessionAnswer {
  /** A pass as Stats counts it: Hard, Good or Easy. Only Again is a lapse. */
  remembered: boolean;
  durationMs: number;
}

/** The answers behind the session summary, with the undone ones kept so Redo restores them. */
export interface SessionTally {
  answers: readonly SessionAnswer[];
  undone: readonly SessionAnswer[];
}

/** Longest a single card counts as time spent, so a card left open does not. */
const MAX_ANSWER_MS = 120_000;

export const EMPTY_SESSION_TALLY: SessionTally = { answers: [], undone: [] };

export function tallyRating(
  { answers }: SessionTally,
  rating: ReviewRating,
  elapsedMs: number,
): SessionTally {
  const answer = { remembered: rating >= 2, durationMs: Math.min(elapsedMs, MAX_ANSWER_MS) };
  return { answers: [...answers, answer], undone: [] };
}

/** Undo can reach past this session's first answer: then there is nothing to take back here. */
export function tallyUndo(tally: SessionTally): SessionTally {
  const last = tally.answers.at(-1);
  if (!last) return tally;
  return { answers: tally.answers.slice(0, -1), undone: [...tally.undone, last] };
}

export function tallyRedo(tally: SessionTally): SessionTally {
  const last = tally.undone.at(-1);
  if (!last) return tally;
  return { answers: [...tally.answers, last], undone: tally.undone.slice(0, -1) };
}
