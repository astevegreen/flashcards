import { describe, expect, it } from 'vitest';
import {
  applyReviewToSchedule,
  createInitialSchedule,
  previewIntervals,
} from '../src/fsrs/scheduler.ts';
import type { ReviewRating } from '../src/model/types.ts';

// A clock that ran fast and was then corrected leaves cards last reviewed in the "future".
// ts-fsrs throws when the review falls on an earlier UTC day than the last one.
const MINUTE = 60_000;
const LAST = Date.UTC(2026, 5, 10, 0, 5);
const RATINGS: ReviewRating[] = [1, 2, 3, 4];

describe('a clock behind the last review', () => {
  // Same UTC day, just across midnight UTC, and over a day.
  it.each([1, 6, 1500])('counts %i minutes back as no time since that review', (minutes) => {
    const now = LAST - minutes * MINUTE;
    for (const first of RATINGS) {
      const schedule = applyReviewToSchedule(createInitialSchedule(0), first, LAST).next;
      // The buttons show the usual intervals, without the clock error.
      expect(previewIntervals(schedule, now)).toEqual(previewIntervals(schedule, LAST));
      for (const rating of RATINGS) {
        expect(applyReviewToSchedule(schedule, rating, now)).toEqual(
          applyReviewToSchedule(schedule, rating, LAST),
        );
      }
    }
  });

  it('leaves a review after the last one, and a first review, at their own time', () => {
    const first = applyReviewToSchedule(createInitialSchedule(LAST), 3, LAST - 1500 * MINUTE).next;
    expect(first.last_review).toBe(LAST - 1500 * MINUTE);
    expect(applyReviewToSchedule(first, 3, LAST).next.last_review).toBe(LAST);
  });
});
