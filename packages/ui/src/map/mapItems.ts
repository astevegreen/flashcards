import type { CardFilter } from '@flash/core';
import {
  isDeckSection,
  noTopicFilter,
  overlookedTopics,
  splitMapTopics,
  suggestTopic,
  topicFilter,
  type TopicCounts,
  type TopicGrouping,
  type TopicNode,
  type TopicSuggestion,
} from '@flash/core/stats';
import { plural } from './topicStates.tsx';

/** One thing on the map that opens a sheet: a topic, the centre, or the cards without a topic. */
export interface MapItem {
  /** `topic:<tag key>`, so no tag can take the id of the other two. */
  id: string;
  /** The tag key, for a topic. */
  topicKey?: string;
  label: string;
  /** What the Study button calls it. */
  noun: 'topic' | 'section' | 'words' | 'deck' | 'cards';
  counts: TopicCounts;
  /** Omitted = the whole deck. */
  filter?: CardFilter;
  suggested: boolean;
  overlooked: boolean;
  /** Why it is marked, in words. */
  notes: string[];
  subtopics: number;
  /** For a shared character, the words that share it, which its sheet lists. */
  wordIds?: readonly string[];
}

export interface MapLevel {
  centre: MapItem;
  /** The topics the map shows as bubbles, largest first. */
  shown: MapItem[];
  /** The rest, and the deck's cards without a topic. */
  more: MapItem[];
  suggested: MapItem | undefined;
}

const MS_PER_DAY = 86_400_000;

function suggestionReason(counts: TopicCounts, { reason }: TopicSuggestion): string {
  if (reason === 'needsWork') {
    return counts.needsWork === 1 ? '1 card needs work' : `${counts.needsWork} cards need work`;
  }
  return `${counts.unstudied} of ${plural(counts.total, 'card')} not studied yet`;
}

function overlookedReason(lastAnsweredAt: number | undefined, nowMs: number): string {
  if (lastAnsweredAt === undefined) return 'Overlooked: never studied';
  const days = Math.floor((nowMs - lastAnsweredAt) / MS_PER_DAY);
  return `Overlooked: not studied for ${plural(days, 'day')}`;
}

/** The open topics from the deck down. Stops at the first that a change has taken away. */
export function resolvePath(topics: readonly TopicNode[], keys: readonly string[]): TopicNode[] {
  const path: TopicNode[] = [];
  let level = topics;
  for (const key of keys) {
    const node = level.find((t) => t.key === key);
    if (!node || node.children.length === 0) break;
    path.push(node);
    level = node.children;
  }
  return path;
}

function nounOf(node: TopicNode): MapItem['noun'] {
  if (isDeckSection(node)) return 'section';
  return node.noteIds ? 'words' : 'topic';
}

const UNMARKED = { suggested: false, overlooked: false, notes: [], subtopics: 0 };

/** A grouping as the Group by list names it: "Topic", "Core › Step", "All tags". */
export function groupingLabel({ names }: TopicGrouping): string {
  if (names.length === 0) return 'All tags';
  return names.map((name) => name.charAt(0).toUpperCase() + name.slice(1)).join(' › ');
}

/** Everything one level of the map shows. `centre` undefined = the deck itself. */
export function mapLevel(
  deck: { id: string; name: string },
  deckCounts: TopicCounts,
  grouping: Pick<TopicGrouping, 'key' | 'topics' | 'rest'>,
  centre: TopicNode | undefined,
  nowMs: number,
): MapLevel {
  const topics = centre?.children ?? grouping.topics;
  const suggestion = suggestTopic(topics);
  const overlooked = overlookedTopics(topics, nowMs);
  const always = new Set(overlooked);
  if (suggestion) always.add(suggestion.key);

  const toItem = (node: TopicNode): MapItem => {
    const noun = nounOf(node);
    const suggested = suggestion?.key === node.key;
    const isOverlooked = overlooked.has(node.key);
    return {
      id: `topic:${node.key}`,
      topicKey: node.key,
      label: node.label,
      noun,
      counts: node.counts,
      filter: topicFilter(deck.id, node),
      suggested,
      overlooked: isOverlooked,
      notes: [
        ...(suggested ? [`Suggested next: ${suggestionReason(node.counts, suggestion)}`] : []),
        ...(isOverlooked ? [overlookedReason(node.lastAnsweredAt, nowMs)] : []),
      ],
      subtopics: node.children.length,
      ...(noun === 'words' && node.noteIds ? { wordIds: node.noteIds } : {}),
    };
  };

  const split = splitMapTopics(topics, always);
  const shown = split.shown.map(toItem);
  const more = split.more.map(toItem);
  if (!centre && topics.length > 0 && grouping.rest.total > 0) {
    more.push({
      ...UNMARKED,
      id: 'no-topic',
      label: grouping.key === undefined ? 'No topic' : 'Other cards',
      noun: 'cards',
      counts: grouping.rest,
      filter: noTopicFilter(deck.id, topics),
    });
  }
  return {
    centre: centre
      ? {
          ...toItem(centre),
          // Its own id per topic, so an open sheet never turns into the deck's.
          id: `centre:${centre.key}`,
          suggested: false,
          overlooked: false,
          notes: [],
          subtopics: 0,
        }
      : { ...UNMARKED, id: 'centre', label: deck.name, noun: 'deck', counts: deckCounts },
    shown,
    more,
    suggested: shown.find((item) => item.suggested),
  };
}
