import { compareCodeUnits } from '../compare.ts';
import type { CardFilter } from '../study/filter.ts';
import type { DeckTopicProgress, TopicNode } from './topics.ts';

/**
 * What the deck map does with the counts of `topics.ts`: which topics it shows, which it marks, and
 * the filter that studies one.
 */

/** A topic counts as overlooked once none of its cards was answered for this many days. */
export const OVERLOOKED_AFTER_DAYS = 14;

/** Topics shown as bubbles before the rest go under "More topics". Overlooked ones always show. */
export const MAP_TOPIC_LIMIT = 12;

const MS_PER_DAY = 86_400_000;

/**
 * Tag keys among `topics` that were never answered, or not for {@link OVERLOOKED_AFTER_DAYS}. Two
 * cases are not neglect:
 * - none of the topics was ever answered, so the whole level is simply new;
 * - every card is mastered: a long gap is then what the schedule asked for.
 */
export function overlookedTopics(topics: readonly TopicNode[], nowMs: number): Set<string> {
  const overlooked = new Set<string>();
  if (!topics.some((t) => t.lastAnsweredAt !== undefined)) return overlooked;
  for (const { key, counts, lastAnsweredAt } of topics) {
    if (counts.mastered === counts.total) continue;
    if (
      lastAnsweredAt === undefined ||
      nowMs - lastAnsweredAt >= OVERLOOKED_AFTER_DAYS * MS_PER_DAY
    ) {
      overlooked.add(key);
    }
  }
  return overlooked;
}

/** The topic to study next, and which count made it the pick. */
export interface TopicSuggestion {
  key: string;
  reason: 'needsWork' | 'unstudied';
}

/**
 * The topic with the most Needs work cards; when none has any, the one with the largest unstudied
 * share. Ties go to the larger topic, then to key order. `undefined` when nothing is left to do.
 */
export function suggestTopic(topics: readonly TopicNode[]): TopicSuggestion | undefined {
  const pick = (score: (t: TopicNode) => number): TopicNode | undefined =>
    topics
      .filter((t) => score(t) > 0)
      .sort((a, b) => score(b) - score(a) || compareTopicSize(a, b))[0];
  const weakest = pick((t) => t.counts.needsWork);
  if (weakest) return { key: weakest.key, reason: 'needsWork' };
  const newest = pick((t) => t.counts.unstudied / t.counts.total);
  return newest && { key: newest.key, reason: 'unstudied' };
}

/** Most cards first, then by key. */
function compareTopicSize(a: TopicNode, b: TopicNode): number {
  return b.counts.total - a.counts.total || compareCodeUnits(a.key, b.key);
}

/**
 * Splits one level's topics into the bubbles and the "More topics" list, largest first: the
 * {@link MAP_TOPIC_LIMIT} largest, plus every topic in `always` (overlooked, suggested). A list of
 * one would only hide a topic, so that one is shown.
 */
export function splitMapTopics(
  topics: readonly TopicNode[],
  always: ReadonlySet<string>,
): { shown: TopicNode[]; more: TopicNode[] } {
  const sorted = [...topics].sort(compareTopicSize);
  const more = sorted.slice(MAP_TOPIC_LIMIT).filter((t) => !always.has(t.key));
  if (more.length <= 1) return { shown: sorted, more: [] };
  const hidden = new Set(more);
  return { shown: sorted.filter((t) => !hidden.has(t)), more };
}

/** The filter whose cards are exactly those counted for the topic `key` of a deck. */
export function topicFilter(deckId: string, key: string): CardFilter {
  return { deckIds: [deckId], categories: { mode: 'any', tags: [key] } };
}

/**
 * The filter for a deck's cards without a topic: no top-level topic matches them. Only for a deck
 * that has topics; without any, "none of no tags" would match every card.
 */
export function noTopicFilter(deckId: string, progress: DeckTopicProgress): CardFilter {
  return {
    deckIds: [deckId],
    categories: { mode: 'none', tags: progress.topics.map((t) => t.key) },
  };
}
