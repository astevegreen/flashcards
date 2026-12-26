import type { ReviewRating } from '@flash/core';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SESSION_TALLY,
  tallyRating,
  tallyRedo,
  tallyUndo,
  type SessionTally,
} from '../src/study/sessionTally.ts';

const review = (tally: SessionTally, cardId: string, rating: ReviewRating, elapsedMs = 1000) =>
  tallyRating(tally, { cardId, rating, elapsedMs, practice: false });
const practice = (tally: SessionTally, cardId: string, rating: ReviewRating) =>
  tallyRating(tally, { cardId, rating, elapsedMs: 1000, practice: true });
const cardsOf = (tally: SessionTally) => tally.answers.map((a) => a.cardId);

/** Three reviews: `a` forgotten, `b` good, `c` easy. */
const three = review(review(review(EMPTY_SESSION_TALLY, 'a', 1), 'b', 3), 'c', 4);

describe('the session summary tally', () => {
  it('counts Hard as remembered, like Stats, and only Again as forgotten', () => {
    const all = ([1, 2, 3, 4] as const).reduce(
      (tally, rating) => review(tally, `card-${rating}`, rating),
      EMPTY_SESSION_TALLY,
    );
    expect(all.answers.map((a) => a.remembered)).toEqual([false, true, true, true]);
  });

  it('caps the time a card left open adds', () => {
    const left = review(EMPTY_SESSION_TALLY, 'a', 3, 3_600_000);
    expect(left.answers[0]?.durationMs).toBe(120_000);
  });

  it('gives an undone answer back on redo, in order', () => {
    const undone = tallyUndo(tallyUndo(three, 'c'), 'b');
    expect(cardsOf(undone)).toEqual(['a']);
    expect(cardsOf(tallyRedo(undone, 'b'))).toEqual(['a', 'b']);
    expect(tallyRedo(tallyRedo(undone, 'b'), 'c')).toEqual(three);
  });

  it('forgets undone answers once a card is reviewed again', () => {
    const tally = review(tallyUndo(three, 'c'), 'd', 3);
    expect(tallyRedo(tally, 'c')).toBe(tally);
  });

  it('takes back the last of several answers to one card', () => {
    const twice = review(three, 'a', 3);
    expect(tallyUndo(twice, 'a').answers).toEqual(three.answers);
  });

  it('ignores an undo or redo of a review from before this session', () => {
    const undone = tallyUndo(review(EMPTY_SESSION_TALLY, 'a', 3), 'a');
    // Undo goes on into an older review, which Redo then brings back first.
    expect(tallyUndo(undone, 'old')).toBe(undone);
    expect(tallyRedo(undone, 'old')).toBe(undone);
    expect(cardsOf(tallyRedo(undone, 'a'))).toEqual(['a']);
  });

  it('restores the right answer after Redo dropped a card reviewed on another device', () => {
    const undone = tallyUndo(tallyUndo(three, 'c'), 'b');
    // `b` was dropped, so the next redo is `c`.
    expect(cardsOf(tallyRedo(undone, 'c'))).toEqual(['a', 'c']);
  });

  it('keeps practice answers and reviews apart', () => {
    const undone = tallyUndo(three, 'c');
    const practised = practice(practice(undone, 'b', 1), 'c', 1);
    // Practice doesn't clear the app's redo list, so the review still comes back.
    expect(cardsOf(tallyRedo(practised, 'c'))).toEqual(['a', 'b', 'b', 'c', 'c']);
    // A practice undo takes the last practice answer, for good.
    expect(tallyUndo(tallyUndo(practised, undefined), undefined)).toEqual(undone);
    // Undoing the review of `b` leaves the later practice answer to it.
    expect(tallyUndo(practised, 'b').answers.map((a) => a.practice)).toEqual([false, true, true]);
  });
});
