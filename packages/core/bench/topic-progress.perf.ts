import { describe, expect, it } from 'vitest';
import { computeDeckTopicProgress } from '../src/stats/topics.ts';
import { buildLargeCollection } from '../tests/helpers/large-collection.ts';
import { medianMs } from './median.ts';

const CARDS = 20_000;

/** What opening a deck's map computes: 30 topics in 6 groups, two on every note. */
describe('deck topic progress, 20k cards', () => {
  it('computeDeckTopicProgress', () => {
    const { state } = buildLargeCollection(CARDS, 0);
    let n = 0;
    for (const note of state.notes.values()) {
      const topic = n % 30;
      note.tags = [`group-${topic % 6}::topic-${topic}`, `level-${n % 4}`];
      n += 1;
    }
    const run = () => computeDeckTopicProgress(state, 'deck-perf');
    const median = medianMs(run);
    console.info(`[P2] deck topic progress: median ${median.toFixed(1)} ms`);
    const progress = run();
    expect(progress.counts.total).toBe(CARDS);
    expect(progress.topics).toHaveLength(10);
  });
});
