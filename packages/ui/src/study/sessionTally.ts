import type { ReviewRating } from '@flash/core';

interface SessionAnswer {
  cardId: string;
  /** A practice answer: only its practice session can undo it, and nothing redoes it. */
  practice: boolean;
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
  { answers, undone }: SessionTally,
  answer: { cardId: string; rating: ReviewRating; elapsedMs: number; practice: boolean },
): SessionTally {
  const { cardId, rating, elapsedMs, practice } = answer;
  const added = {
    cardId,
    practice,
    remembered: rating >= 2,
    durationMs: Math.min(elapsedMs, MAX_ANSWER_MS),
  };
  // As the app's own Redo list: a review clears it, a practice answer leaves it alone.
  return { answers: [...answers, added], undone: practice ? undone : [] };
}

/**
 * Takes back the last answer to `cardId`, or the last practice answer when it is `undefined`. The
 * card is named because Undo and Redo also reach reviews from before this session, which have
 * nothing here to take back or restore.
 */
export function tallyUndo(tally: SessionTally, cardId: string | undefined): SessionTally {
  const at = tally.answers.findLastIndex((a) =>
    cardId === undefined ? a.practice : !a.practice && a.cardId === cardId,
  );
  const answer = tally.answers[at];
  if (!answer) return tally;
  return {
    answers: tally.answers.filter((_, i) => i !== at),
    undone: answer.practice ? tally.undone : [...tally.undone, answer],
  };
}

export function tallyRedo(tally: SessionTally, cardId: string | undefined): SessionTally {
  const at = tally.undone.findLastIndex((a) => a.cardId === cardId);
  const answer = tally.undone[at];
  if (!answer) return tally;
  return { answers: [...tally.answers, answer], undone: tally.undone.filter((_, i) => i !== at) };
}
