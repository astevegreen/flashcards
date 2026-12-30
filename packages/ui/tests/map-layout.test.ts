import type { TopicCounts } from '@flash/core/stats';
import { describe, expect, it } from 'vitest';
import { bubbleRadius, BUBBLE_ZONE, CENTRE_RADIUS, layoutMap } from '../src/map/mapLayout.ts';
import { masteredPercent, ringArcs } from '../src/map/topicStates.tsx';

const counts = (patch: Partial<Omit<TopicCounts, 'total'>>): TopicCounts => {
  const c = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, ...patch };
  return { ...c, total: c.unstudied + c.studied + c.mastered + c.needsWork };
};

describe('layoutMap', () => {
  it.each([240, 304, 390, 840])('reads from the top down in order at %i px', (width) => {
    const plain = layoutMap(9, width);
    const ordered = layoutMap(9, width, 1, true);
    for (const [i, a] of ordered.topics.entries()) {
      const next = ordered.topics[i + 1];
      if (next) expect(next.y > a.y || (next.y === a.y && next.x > a.x)).toBe(true);
    }
    const cells = (map: typeof plain) => new Set(map.topics.map(({ x, y }) => `${x},${y}`));
    expect(cells(ordered)).toEqual(cells(plain));
  });

  it.each([
    [240, 1],
    [304, 1],
    [304, 1.4],
    [304, 3],
    [390, 1],
    [560, 1],
    [840, 1.2],
    [1100, 1],
  ])('gives every topic a cell of its own inside %i px at text size %f', (width, textScale) => {
    for (const count of [0, 1, 2, 5, 6, 12, 13, 30]) {
      const map = layoutMap(count, width, textScale);
      expect(map.topics).toHaveLength(count);
      const cells = [map.centre, ...map.topics];
      for (const [i, a] of cells.entries()) {
        expect(a.x - map.cellWidth / 2).toBeGreaterThanOrEqual(-0.01);
        expect(a.x + map.cellWidth / 2).toBeLessThanOrEqual(width + 0.01);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.y + map.cellHeight).toBeLessThanOrEqual(map.height + 0.01);
        for (const b of cells.slice(i + 1)) {
          const apart =
            Math.abs(a.x - b.x) >= map.cellWidth - 0.01 ||
            Math.abs(a.y - b.y) >= map.cellHeight - 0.01;
          expect(apart, `${count} topics: ${JSON.stringify([a, b])}`).toBe(true);
        }
      }
    }
  });

  it('puts topics on both sides of the centre, and the centre near the top', () => {
    const phone = layoutMap(2, 304);
    expect(new Set(phone.topics.map((t) => Math.sign(t.x - phone.centre.x)))).toEqual(
      new Set([-1, 1]),
    );
    const long = layoutMap(30, 304);
    expect(long.centre.y).toBeLessThanOrEqual(1.5 * long.cellHeight);
  });
});

describe('bubbles', () => {
  it('grow with their cards and fit their cell', () => {
    expect(bubbleRadius(10, 40)).toBeLessThan(bubbleRadius(40, 40));
    expect(bubbleRadius(40, 40)).toBeLessThan(CENTRE_RADIUS);
    expect(CENTRE_RADIUS * 2).toBeLessThanOrEqual(BUBBLE_ZONE);
    expect(bubbleRadius(0, 0)).toBeGreaterThan(0);
  });

  it('draw one arc per state present, however small its share', () => {
    const arcs = ringArcs(counts({ mastered: 500, needsWork: 1, unstudied: 3 }), 30);
    expect(arcs.map((a) => a.state)).toEqual(['mastered', 'needsWork', 'unstudied']);
    expect(new Set(arcs.map((a) => a.path)).size).toBe(3);
    expect(ringArcs(counts({ studied: 4 }), 30)).toHaveLength(1);
    expect(ringArcs(counts({}), 30)).toEqual([]);
  });

  it('show 100% only when every card is mastered', () => {
    expect(masteredPercent(counts({ mastered: 999, studied: 1 }))).toBe(99);
    expect(masteredPercent(counts({ mastered: 3 }))).toBe(100);
    expect(masteredPercent(counts({}))).toBe(0);
  });
});
