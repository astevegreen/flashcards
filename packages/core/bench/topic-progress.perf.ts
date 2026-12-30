import { describe, expect, it } from 'vitest';
import { deckGroupings } from '../src/stats/topic-groupings.ts';
import { noTopicFilter } from '../src/stats/topic-map.ts';
import { computeDeckTopicProgress } from '../src/stats/topics.ts';
import { filterCards } from '../src/study/filter.ts';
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

  it('the "Other cards" filter over 300 lessons', () => {
    const { state } = buildLargeCollection(CARDS, 0);
    let n = 0;
    for (const note of state.notes.values()) {
      note.tags = n % 10 === 0 ? ['extra'] : [`lesson::${n % 300}`];
      n += 1;
    }
    const progress = computeDeckTopicProgress(state, 'deck-perf');
    const lesson = deckGroupings(progress)[0];
    expect(lesson?.key).toBe('lesson');
    const filter = noTopicFilter('deck-perf', lesson?.topics ?? []);
    const run = () => filterCards(state, filter, { nowMs: Date.now(), tzOffsetMinutes: 0 });
    console.info(`[P2] other cards filter: median ${medianMs(run).toFixed(1)} ms`);
    expect(run()).toHaveLength(lesson?.rest.total ?? -1);
  });
});
