import { describe, expect, it } from 'vitest';
import {
  MAP_TOPIC_LIMIT,
  OVERLOOKED_AFTER_DAYS,
  overlookedTopics,
  splitMapTopics,
  suggestTopic,
  type TopicCounts,
  type TopicNode,
} from '../src/stats/index.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 29, 9);

function topic(
  key: string,
  states: Partial<Omit<TopicCounts, 'total'>>,
  lastAnsweredAt?: number,
): TopicNode {
  const c = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, ...states };
  const counts = { ...c, total: c.unstudied + c.studied + c.mastered + c.needsWork };
  return {
    key,
    label: key,
    counts,
    own: counts,
    lastAnsweredAt,
    children: [],
  };
}

const keys = (topics: readonly TopicNode[]) => topics.map((t) => t.key);

describe('overlookedTopics', () => {
  it('marks topics never answered, or not for 14 days', () => {
    const edge = NOW - OVERLOOKED_AFTER_DAYS * DAY;
    const topics = [
      topic('never', { unstudied: 2 }),
      topic('old', { studied: 2 }, edge),
      topic('recent', { studied: 2 }, edge + 1),
    ];
    expect([...overlookedTopics(topics, NOW)]).toEqual(['never', 'old']);
  });

  it('marks nothing on a level where no topic was ever answered', () => {
    expect(overlookedTopics([topic('a', { unstudied: 1 }), topic('b', {})], NOW).size).toBe(0);
  });

  it('leaves out a fully mastered topic, whose long gap the schedule asked for', () => {
    const topics = [topic('known', { mastered: 5 }, NOW - 90 * DAY)];
    expect(overlookedTopics(topics, NOW).size).toBe(0);
  });
});

describe('suggestTopic', () => {
  it('picks the most Needs work cards, before any unstudied share', () => {
    const topics = [
      topic('new', { unstudied: 50 }),
      topic('few', { needsWork: 2, studied: 1 }),
      topic('most', { needsWork: 3, mastered: 40 }),
    ];
    expect(suggestTopic(topics)).toEqual({ key: 'most', reason: 'needsWork' });
  });

  it('else picks the largest unstudied share, then the larger topic, then key order', () => {
    const half = topic('half', { unstudied: 20, mastered: 20 });
    expect(suggestTopic([half, topic('all', { unstudied: 3 })])).toEqual({
      key: 'all',
      reason: 'unstudied',
    });
    const tied = [topic('b', { unstudied: 4 }), topic('a', { unstudied: 4 })];
    expect(suggestTopic([...tied, topic('small', { unstudied: 3 })])?.key).toBe('a');
  });

  it('suggests nothing when every card is studied and none needs work', () => {
    expect(suggestTopic([topic('a', { mastered: 2, studied: 1 })])).toBeUndefined();
    expect(suggestTopic([])).toBeUndefined();
  });
});

describe('splitMapTopics', () => {
  const many = Array.from({ length: MAP_TOPIC_LIMIT + 5 }, (_, i) =>
    topic(`t${String(i).padStart(2, '0')}`, { unstudied: 100 - i }),
  );

  it('shows the largest topics first and lists the rest', () => {
    const { shown, more } = splitMapTopics([...many].reverse(), new Set());
    expect(keys(shown)).toEqual(keys(many.slice(0, MAP_TOPIC_LIMIT)));
    expect(keys(more)).toEqual(keys(many.slice(MAP_TOPIC_LIMIT)));
  });

  it('always shows the ones asked for', () => {
    const { shown, more } = splitMapTopics(many, new Set(['t15']));
    expect(keys(shown).at(-1)).toBe('t15');
    expect(shown.length + more.length).toBe(many.length);
    expect(keys(more)).not.toContain('t15');
  });

  it('never lists a single leftover topic', () => {
    const { shown, more } = splitMapTopics(many.slice(0, MAP_TOPIC_LIMIT + 1), new Set());
    expect(shown).toHaveLength(MAP_TOPIC_LIMIT + 1);
    expect(more).toEqual([]);
  });
});
