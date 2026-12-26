import type { ReviewRating } from '@flash/core';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SESSION_TALLY,
  tallyRating,
  tallyRedo,
  tallyUndo,
} from '../src/study/sessionTally.ts';

const rated = (...ratings: ReviewRating[]) =>
  ratings.reduce((tally, rating) => tallyRating(tally, rating, 1000), EMPTY_SESSION_TALLY);

describe('the session summary tally', () => {
  it('counts Hard as remembered, like Stats, and only Again as forgotten', () => {
    expect(rated(1, 2, 3, 4).answers.map((a) => a.remembered)).toEqual([false, true, true, true]);
  });

  it('caps the time a card left open adds', () => {
    expect(tallyRating(EMPTY_SESSION_TALLY, 3, 3_600_000).answers[0]?.durationMs).toBe(120_000);
  });

  it('gives an undone answer back on redo, in order', () => {
    const three = rated(1, 3, 4);
    const undone = tallyUndo(tallyUndo(three));
    expect(undone.answers).toEqual(three.answers.slice(0, 1));
    expect(tallyRedo(undone).answers).toEqual(three.answers.slice(0, 2));
    expect(tallyRedo(tallyRedo(undone))).toEqual(three);
  });

  it('forgets undone answers once a card is rated again', () => {
    const tally = tallyRating(tallyUndo(rated(1)), 3, 1000);
    expect(tallyRedo(tally)).toBe(tally);
    expect(tally.answers).toHaveLength(1);
  });

  it('ignores an undo or redo of a review from before this session', () => {
    expect(tallyUndo(EMPTY_SESSION_TALLY)).toBe(EMPTY_SESSION_TALLY);
    expect(tallyRedo(EMPTY_SESSION_TALLY)).toBe(EMPTY_SESSION_TALLY);
  });
});
