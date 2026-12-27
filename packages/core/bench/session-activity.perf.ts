import { describe, expect, it } from 'vitest';
import type { CollectionState } from '../src/events/replay.ts';
import { deserializeCollectionState, serializeLocalSnapshot } from '../src/events/snapshot.ts';
import type { ReviewRecord } from '../src/model/types.ts';
import { computeCollectionStats, computeStudyActivity } from '../src/stats/stats.ts';
import { buildLargeCollection, NOW } from '../tests/helpers/large-collection.ts';
import { medianMs } from './median.ts';

const CARDS = 20_000;
const REVIEWS_PER_CARD = 10;
const DAY = 86_400_000;

/** Gives every card ten reviews over the last 200 days, in the shape the snapshot can pack. */
function addPackableHistory(state: CollectionState): void {
  let n = 0;
  for (const cardId of state.cards.keys()) {
    const list: ReviewRecord[] = [];
    for (let i = 0; i < REVIEWS_PER_CARD; i++) {
      const at = NOW - ((n * 7) % 200) * DAY;
      list.push({
        review_id: `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
        card_id: cardId,
        rating: 3,
        reviewed_at: at,
        tz_offset: 0,
        duration_ms: 4000,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: at + DAY,
        hlc: `${at.toString(16).padStart(12, '0')}-0000-dev-a`,
      });
      n += 1;
    }
    state.reviewsByCard.set(cardId, list);
  }
}

/** What the end of a study session shows, first over a log as a launch leaves it: still packed. */
describe('session summary activity, 20k cards with 200k reviews', () => {
  it('computeStudyActivity against the full statistics', () => {
    const { state } = buildLargeCollection(CARDS, 0);
    addPackableHistory(state);
    const packed = deserializeCollectionState(serializeLocalSnapshot(state));
    const options = { nowMs: NOW, tzOffsetMinutes: 0, heatmapDays: 7 };

    const coldMs = (run: () => unknown) => {
      const t0 = performance.now();
      run();
      return performance.now() - t0;
    };
    const activityCold = coldMs(() => computeStudyActivity(packed, options));
    const activity = medianMs(() => computeStudyActivity(packed, options), 5);
    const statsCold = coldMs(() => computeCollectionStats(packed, options));
    console.info(
      `[P2] session activity: first ${activityCold.toFixed(1)} ms, median ${activity.toFixed(1)} ms; full statistics first ${statsCold.toFixed(1)} ms`,
    );
    expect(computeStudyActivity(packed, options).totalDaysStudied).toBe(200);
  });
});
