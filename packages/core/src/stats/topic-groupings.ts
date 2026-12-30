import { compareCodeUnits } from '../compare.ts';
import { TAG_HIERARCHY_SEPARATOR } from '../tags/index.ts';
import { DECK_ORDER_KEY } from './deck-sections.ts';
import { HANJA_KEY } from './hanja-groups.ts';
import { MAP_TOPIC_LIMIT } from './topic-map.ts';
import type { DeckTopicProgress, TopicCounts, TopicNode } from './topics.ts';

/**
 * The ways one deck's map can be grouped. A deck's tags often say several things at once (topic,
 * level, part of speech). When they are written as `topic::food` and `level::1`, each of those
 * parent tags is a grouping, and the map can start from one instead of mixing them all.
 *
 * This reads only the shape of the tags, so it works for any deck, made here or imported.
 */
export interface TopicGrouping {
  /**
   * The parent tag's key (`topic`), `undefined` for every top-level tag together,
   * {@link DECK_ORDER_KEY} for the deck in its own order, or {@link HANJA_KEY} for shared Hanja.
   */
  key: string | undefined;
  /** The parent tag's name, outermost level first. Empty for every tag together. */
  names: readonly string[];
  /** The topics the map starts with, sorted by key; for the deck's own order, its sections. */
  topics: readonly TopicNode[];
  /**
   * Cards of the deck in none of `topics`. Always none for shared Hanja, which shows only the words
   * that share a character.
   */
  rest: TopicCounts;
}

/** Share of the deck's cards a parent tag must cover to be offered as a grouping. */
export const GROUPING_MIN_COVERAGE = 0.5;

/**
 * Share it must cover to be picked without being named like a topic. A lower one could be a large
 * topic (`food` in a cooking deck), and starting there would hide the others.
 */
export const GROUPING_AUTO_COVERAGE = 0.9;

/** What people call a topic, lowercase, in the languages the app teaches. */
const TOPIC_NAMES: ReadonlySet<string> = new Set([
  'topic',
  'topics',
  'theme',
  'themes',
  'subject',
  'subjects',
  'category',
  'categories',
  '주제',
  '테마',
  '분류',
  '카테고리',
  'トピック',
  'テーマ',
  'カテゴリー',
  'カテゴリ',
  '話題',
  '分類',
  '主题',
  '主題',
  '话题',
  '分类',
  '类别',
  '類別',
]);

function restOf(deck: TopicCounts, node: TopicNode): TopicCounts {
  const rest = (state: keyof TopicCounts) => deck[state] - node.counts[state] + node.own[state];
  return {
    unstudied: rest('unstudied'),
    studied: rest('studied'),
    mastered: rest('mastered'),
    needsWork: rest('needsWork'),
    total: rest('total'),
  };
}

/** Cards of the deck that are in one of the grouping's topics. */
const covered = (deck: TopicCounts, grouping: TopicGrouping): number =>
  deck.total - grouping.rest.total;

/**
 * The groupings of a deck: each tag with two or more subtopics that together cover at least
 * {@link GROUPING_MIN_COVERAGE} of its cards, in key order, then every tag together, then the deck
 * in its own order. The last two are left out when they would be empty, unless nothing else is left.
 * Shared Hanja comes last, when the deck has any; no map opens on it by itself.
 */
export function deckGroupings(progress: DeckTopicProgress): TopicGrouping[] {
  const deck = progress.counts;
  const groupings: TopicGrouping[] = [];
  const visit = (nodes: readonly TopicNode[], outer: readonly string[]): void => {
    for (const node of nodes) {
      const names = [...outer, node.label];
      if (node.children.length > 1) {
        const grouping = { key: node.key, names, topics: node.children, rest: restOf(deck, node) };
        if (covered(deck, grouping) >= deck.total * GROUPING_MIN_COVERAGE) groupings.push(grouping);
      }
      visit(node.children, names);
    }
  };
  visit(progress.topics, []);
  const { topics, noTopic, sections, hanja } = progress;
  const none = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, total: 0 };
  if (topics.length > 0 || sections.length === 0) {
    groupings.push({ key: undefined, names: [], topics, rest: noTopic });
  }
  if (sections.length > 0) {
    groupings.push({ key: DECK_ORDER_KEY, names: ['Deck order'], topics: sections, rest: none });
  }
  if (hanja.length > 0) {
    groupings.push({ key: HANJA_KEY, names: ['Shared Hanja'], topics: hanja, rest: none });
  }
  return groupings;
}

function isNamedTopic({ key }: TopicGrouping): boolean {
  const name = key?.split(TAG_HIERARCHY_SEPARATOR).at(-1)?.trim();
  return name !== undefined && TOPIC_NAMES.has(name);
}

/**
 * The grouping a map opens on: one named like a topic, else one that covers nearly every card
 * ({@link GROUPING_AUTO_COVERAGE}), else every tag together, else the deck's own order. Among several, the one that covers
 * the most cards, then the one with the most topics (up to what the map shows), then key order.
 */
export function defaultGrouping(
  progress: DeckTopicProgress,
  groupings: readonly TopicGrouping[],
): TopicGrouping | undefined {
  const deck = progress.counts;
  const shown = (g: TopicGrouping) => Math.min(g.topics.length, MAP_TOPIC_LIMIT);
  const best = (candidates: readonly TopicGrouping[]): TopicGrouping | undefined =>
    candidates.toSorted(
      (a, b) =>
        covered(deck, b) - covered(deck, a) ||
        shown(b) - shown(a) ||
        compareCodeUnits(a.key ?? '', b.key ?? ''),
    )[0];
  const parents = groupings.filter(
    (g) => g.key !== undefined && g.key !== DECK_ORDER_KEY && g.key !== HANJA_KEY,
  );
  return (
    best(parents.filter(isNamedTopic)) ??
    best(parents.filter((g) => covered(deck, g) >= deck.total * GROUPING_AUTO_COVERAGE)) ??
    groupings.find((g) => g.key === undefined) ??
    groupings[0]
  );
}
