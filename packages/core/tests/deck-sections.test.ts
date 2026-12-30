// The deck map of a deck without tags: its words in deck order, cut into sections.
import { describe, expect, it } from 'vitest';
import { createEmptyState, type CollectionState } from '../src/events/replay.ts';
import {
  computeDeckTopicProgress,
  DECK_ORDER_KEY,
  deckGroupings,
  deckSections,
  defaultGrouping,
  MAX_SECTIONS,
  overlookedTopics,
  splitMapTopics,
  suggestTopic,
  topicFilter,
  type SectionWord,
  type TopicNode,
} from '../src/stats/index.ts';
import type { Note } from '../src/model/types.ts';
import { filterCardIds, isCardFilterEmpty } from '../src/study/filter.ts';
import { normalizeCardFilter } from '../src/study/filter-normalize.ts';
import { buildLargeCollection } from './helpers/large-collection.ts';

const CTX = { nowMs: Date.UTC(2026, 11, 29), tzOffsetMinutes: 0 };

type States = Partial<Omit<SectionWord['counts'], 'total'>>;

function word(order: number, states: States = { unstudied: 1 }, answered?: number): SectionWord {
  const c = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, ...states };
  return {
    note: { id: `n${String(order).padStart(6, '0')}`, created_order: order } as Note,
    counts: { ...c, total: c.unstudied + c.studied + c.mastered + c.needsWork },
    lastAnsweredAt: answered,
  };
}
const words = (n: number) => Array.from({ length: n }, (_, i) => word(i));
const labels = (nodes: readonly TopicNode[]) => nodes.map((s) => s.label);

describe('deckSections', () => {
  it('cuts a deck into sections of 25, in deck order whatever order the words come in', () => {
    const sections = deckSections(words(76).toReversed());
    expect(labels(sections)).toEqual(['Words 1–25', 'Words 26–50', 'Words 51–75', 'Word 76']);
    expect(sections[1]?.noteIds?.[0]).toBe('n000025');
    expect(sections.every((s) => s.children.length === 0)).toBe(true);
  });

  it('has none for a deck that fits in one', () => {
    expect(deckSections([])).toEqual([]);
    expect(deckSections(words(25))).toEqual([]);
    expect(deckSections(words(26))).toHaveLength(2);
  });

  it('puts words that share a place in id order', () => {
    const tied = words(30).map((w) => ({ ...w, note: { ...w.note, created_order: 0 } }));
    const ids = deckSections(tied.toReversed()).flatMap((s) => s.noteIds ?? []);
    expect(ids).toEqual(words(30).map((w) => w.note.id));
  });

  it.each([
    [300, 12, 0],
    [301, 4, 4],
    [1_200, 12, 4],
    [1_201, 3, 5],
    [20_000, 8, 5],
    [130_000, 13, 4],
  ])('shows %i words as %i sections, each opening to %i', (count, top, inside) => {
    const sections = deckSections(words(count));
    expect(sections).toHaveLength(top);
    expect(sections[0]?.children).toHaveLength(inside);
    const check = (nodes: readonly TopicNode[], ids: readonly string[]): void => {
      expect(nodes.flatMap((s) => s.noteIds)).toEqual(ids);
      expect(nodes.reduce((sum, s) => sum + s.counts.total, 0)).toBe(ids.length);
      for (const s of nodes) if (s.children.length > 0) check(s.children, s.noteIds ?? []);
    };
    check(
      sections,
      words(count).map((w) => w.note.id),
    );
    if (count <= 120_000) expect(top).toBeLessThanOrEqual(MAX_SECTIONS);
  });

  it('adds up what its words know, and when one was last answered', () => {
    const list = words(50);
    list[0] = word(0, { mastered: 1, needsWork: 1 }, 5);
    list[1] = word(1, { studied: 2 }, 9);
    const [first, second] = deckSections(list);
    expect(first?.counts).toEqual({
      unstudied: 23,
      studied: 2,
      mastered: 1,
      needsWork: 1,
      total: 27,
    });
    expect(first?.lastAnsweredAt).toBe(9);
    expect(second?.lastAnsweredAt).toBeUndefined();
  });
});

describe('words that cannot be studied', () => {
  it('keep their place, so the other words stay in their sections', () => {
    const list = words(60);
    const before = deckSections(list);
    list[2] = word(2, {});
    const after = deckSections(list);
    expect(labels(after)).toEqual(labels(before));
    expect(after.map((s) => s.noteIds)).toEqual(before.map((s) => s.noteIds));
    expect(after.map((s) => s.counts.total)).toEqual([24, 25, 10]);
  });

  it('leave out a section they fill', () => {
    const list = words(60).map((w, i) => (i >= 25 && i < 50 ? word(i, {}) : w));
    expect(labels(deckSections(list))).toEqual(['Words 1–25', 'Words 51–60']);
  });
});

describe('sections on the map', () => {
  it('suggests the first section with new words, not the emptiest one', () => {
    const list = words(75);
    list[0] = word(0, { studied: 1 }, 1);
    const sections = deckSections(list);
    expect(suggestTopic(sections)).toEqual({ key: sections[0]?.key, reason: 'unstudied' });
  });

  it('suggests a section that needs work first, the earlier of two alike', () => {
    const list = words(100);
    list[30] = word(30, { needsWork: 1 }, 1);
    list[60] = word(60, { needsWork: 1 }, 1);
    const sections = deckSections(list);
    expect(suggestTopic(sections)).toEqual({ key: sections[1]?.key, reason: 'needsWork' });
  });

  it('calls a section overlooked only once it was started', () => {
    const list = words(75);
    list[0] = word(0, { studied: 1 }, 1);
    const sections = deckSections(list);
    expect([...overlookedTopics(sections, CTX.nowMs)]).toEqual([sections[0]?.key]);
  });

  it('keeps every section on the map, in deck order', () => {
    const list = words(130_000);
    list[129_999] = word(129_999, { unstudied: 9 });
    const sections = deckSections(list);
    expect(splitMapTopics(sections, new Set())).toEqual({ shown: sections, more: [] });
  });
});

describe('Deck order', () => {
  const deckOf = (count: number, tag: (n: number) => string[]): CollectionState => {
    const { state } = buildLargeCollection(count, 0);
    let n = 0;
    for (const note of state.notes.values()) note.tags = tag(n++);
    return state;
  };
  const keysOf = (state: CollectionState) => {
    const progress = computeDeckTopicProgress(state, 'deck-perf');
    const all = deckGroupings(progress);
    return { keys: all.map((g) => g.key), opensOn: defaultGrouping(progress, all)?.key };
  };

  it('is the map of a deck without tags', () => {
    expect(keysOf(deckOf(60, () => []))).toEqual({
      keys: [DECK_ORDER_KEY],
      opensOn: DECK_ORDER_KEY,
    });
  });

  it('is offered last, and not picked, when a deck has tags', () => {
    expect(keysOf(deckOf(60, (n) => [n % 2 ? 'food' : 'travel']))).toEqual({
      keys: [undefined, DECK_ORDER_KEY],
      opensOn: undefined,
    });
  });

  it('is left out of a deck that fits in one section, which then has every tag together', () => {
    expect(keysOf(deckOf(20, () => [])).keys).toEqual([undefined]);
    expect(keysOf(createEmptyState()).keys).toEqual([undefined]);
  });

  it('leaves out a deleted word, so the later ones move up', () => {
    const state = deckOf(26, () => []);
    const note = [...state.notes.values()][0];
    if (!note) throw new Error('no note');
    note.archived = true;
    expect(computeDeckTopicProgress(state, 'deck-perf').sections).toEqual([]);
  });

  it('never shares its key with a tag', () => {
    const { keys } = keysOf(deckOf(60, (n) => [`${DECK_ORDER_KEY}::${n % 2}`, `::deck-order::a`]));
    expect(keys.filter((key) => key === DECK_ORDER_KEY)).toHaveLength(1);
  });

  it('numbers a word with an empty card, but does not count or study it', () => {
    const state = deckOf(26, () => []);
    const card = [...state.cards.values()][0];
    if (!card) throw new Error('no card');
    card.empty = true;
    const { sections, counts } = computeDeckTopicProgress(state, 'deck-perf');
    expect(sections).toHaveLength(2);
    expect(counts.total).toBe(state.cards.size - 1);
    const ready = sections.flatMap((s) => [
      ...filterCardIds(state, topicFilter('deck-perf', s), { ...CTX, excludeSuspended: true }),
    ]);
    expect(ready).toHaveLength(counts.total);
    expect(ready).not.toContain(card.id);
  });

  it('studies exactly the cards a section counts', () => {
    const state = deckOf(400, () => []);
    const { sections, counts } = computeDeckTopicProgress(state, 'deck-perf');
    const seen = new Set<string>();
    for (const section of sections.flatMap((s) => [s, ...s.children])) {
      const ids = filterCardIds(state, topicFilter('deck-perf', section), CTX);
      expect(ids.size).toBe(section.counts.total);
      for (const id of ids) seen.add(id);
    }
    expect(seen.size).toBe(counts.total);
  });

  it('is a filter for this session only: saving drops its notes', () => {
    const filter = { noteIds: ['n1'] };
    expect(isCardFilterEmpty(filter)).toBe(false);
    expect(normalizeCardFilter(filter)).toEqual({});
  });
});
