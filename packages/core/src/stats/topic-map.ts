import { compareCodeUnits } from '../compare.ts';
import type { CardFilter } from '../study/filter.ts';
import { isDeckSection } from './deck-sections.ts';
import type { TopicNode } from './topics.ts';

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
 *
 * Nor is a section of the deck not reached yet: sections are studied in order. A shared character
 * is never neglected: it is a second way to see words that have their own place in the deck.
 */
export function overlookedTopics(topics: readonly TopicNode[], nowMs: number): Set<string> {
  const overlooked = new Set<string>();
  if (!topics.some((t) => t.lastAnsweredAt !== undefined)) return overlooked;
  for (const topic of topics) {
    const { key, counts, lastAnsweredAt } = topic;
    if (counts.mastered === counts.total) continue;
    if (topic.noteIds && !isDeckSection(topic)) continue;
    if (isDeckSection(topic) && lastAnsweredAt === undefined) continue;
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
 * Sections of the deck go by deck order instead: ties, and which one to start next.
 */
export function suggestTopic(topics: readonly TopicNode[]): TopicSuggestion | undefined {
  const pick = (score: (t: TopicNode) => number): TopicNode | undefined =>
    topics
      .filter((t) => score(t) > 0)
      .sort((a, b) => score(b) - score(a) || (inDeckOrder(topics) ? 0 : compareTopicSize(a, b)))[0];
  const weakest = pick((t) => t.counts.needsWork);
  if (weakest) return { key: weakest.key, reason: 'needsWork' };
  const newest = inDeckOrder(topics)
    ? topics.find((t) => t.counts.unstudied > 0)
    : pick((t) => t.counts.unstudied / t.counts.total);
  return newest && { key: newest.key, reason: 'unstudied' };
}

/** Whether these are sections of the deck, which come sorted and stay in that order. */
const inDeckOrder = (topics: readonly TopicNode[]): boolean =>
  topics[0] !== undefined && isDeckSection(topics[0]);

/** Most cards first, then by key. */
function compareTopicSize(a: TopicNode, b: TopicNode): number {
  return b.counts.total - a.counts.total || compareCodeUnits(a.key, b.key);
}

/**
 * Splits one level's topics into the bubbles and the "More topics" list, largest first: the
 * {@link MAP_TOPIC_LIMIT} largest, plus every topic in `always` (overlooked, suggested). A list of
 * one would only hide a topic, so that one is shown. Sections of the deck are all shown, in order.
 */
export function splitMapTopics(
  topics: readonly TopicNode[],
  always: ReadonlySet<string>,
): { shown: TopicNode[]; more: TopicNode[] } {
  if (inDeckOrder(topics)) return { shown: [...topics], more: [] };
  const sorted = [...topics].sort(compareTopicSize);
  const more = sorted.slice(MAP_TOPIC_LIMIT).filter((t) => !always.has(t.key));
  if (more.length <= 1) return { shown: sorted, more: [] };
  const hidden = new Set(more);
  return { shown: sorted.filter((t) => !hidden.has(t)), more };
}

/** The filter whose cards are exactly those counted for a topic, section or shared character. */
export function topicFilter(
  deckId: string,
  { key, noteIds }: Pick<TopicNode, 'key' | 'noteIds'>,
): CardFilter {
  if (noteIds) return { deckIds: [deckId], noteIds };
  return { deckIds: [deckId], categories: { mode: 'any', tags: [key] } };
}

/**
 * The filter for a deck's cards in none of `topics`, the first level of a grouping. Only for a
 * level that has topics; without any, "none of no tags" would match every card.
 */
export function noTopicFilter(deckId: string, topics: readonly TopicNode[]): CardFilter {
  return {
    deckIds: [deckId],
    categories: { mode: 'none', tags: topics.map((t) => t.key) },
  };
}
