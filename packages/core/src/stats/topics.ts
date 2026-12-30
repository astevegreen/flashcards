import { compareCodeUnits } from '../compare.ts';
import type { CollectionState } from '../events/replay.ts';
import { listSuspendedCardIds } from '../events/suspension.ts';
import { normalizeLanguage } from '../languages/normalize.ts';
import type { CardScheduleState, Note } from '../model/types.ts';
import { getPracticeRecords } from '../study/custom-study.ts';
import { LEECH_CATEGORY } from '../study/filter.ts';
import { normalizeTagText, TAG_HIERARCHY_SEPARATOR } from '../tags/index.ts';
import { deckSections, type SectionWord } from './deck-sections.ts';
import { hanjaGroups } from './hanja-groups.ts';
import { classifyCardMaturity, resolveStatsScope } from './stats.ts';

/**
 * How well each topic of one deck is known (the deck map). A topic is a note tag, and `a::b` is
 * the topic `b` inside `a`, matched as the category filter matches it, so studying a topic covers
 * the cards counted here.
 *
 * Only studyable cards count: suspended and empty cards are left out, as are archived notes, an
 * archived deck, and layouts that are switched off. Statistics counts suspended and empty cards,
 * so its totals can be higher.
 *
 * The automatic `leech` tag is not a topic. It says how a word is going, which `needsWork` covers.
 */

/** Lapses from which a card that is not yet Mastered needs work. Separate from the leech limit. */
export const NEEDS_WORK_LAPSES = 3;

/**
 * - `unstudied`: new.
 * - `studied`: learning, or in review below the mature interval.
 * - `mastered`: mature, by the same rule as Statistics.
 * - `needsWork`: relearning, or {@link NEEDS_WORK_LAPSES} or more lapses and not mastered.
 */
export type TopicCardState = 'unstudied' | 'studied' | 'mastered' | 'needsWork';

/** Cards by state. The four states add up to `total`. */
export type TopicCounts = Record<TopicCardState | 'total', number>;

export interface TopicNode {
  /** Tag key of the whole path (`food::fruit`), as the category filter takes it. */
  key: string;
  /**
   * This level's own name (`Fruit`), in the spelling most notes use. A name without letters says
   * nothing alone, so it follows its parent's: `level::2` is "level 2".
   */
  label: string;
  /** Cards in this topic or any topic inside it, each counted once. */
  counts: TopicCounts;
  /** Those of them in no topic inside this one. */
  own: TopicCounts;
  /**
   * When one of those cards was last answered (Unix ms), `undefined` when none ever was. Practice
   * answers count too: practising a topic is not neglecting it.
   */
  lastAnsweredAt: number | undefined;
  /** Topics directly inside this one, sorted by key. */
  children: TopicNode[];
  /**
   * Only where there is no tag, on a section of the deck (`deck-sections.ts`) or a shared character
   * (`hanja-groups.ts`): the notes in it.
   */
  noteIds?: readonly string[];
}

export interface DeckTopicProgress {
  /** Every studyable card of the deck, each counted once however many topics it has. */
  counts: TopicCounts;
  /** Top-level topics, sorted by key. */
  topics: TopicNode[];
  /** Cards whose note has no topic. */
  noTopic: TopicCounts;
  /** The deck in its own order, in sections. Empty when one section would hold it all. */
  sections: TopicNode[];
  /** The Hanja that several words of a Korean deck share. Empty for any other language. */
  hanja: TopicNode[];
}

/** The state a card counts under. */
export function classifyTopicCard(schedule: CardScheduleState): TopicCardState {
  const maturity = classifyCardMaturity(schedule);
  if (maturity === 'mature') return 'mastered';
  if (schedule.state === 3 || schedule.lapses >= NEEDS_WORK_LAPSES) return 'needsWork';
  return maturity === 'new' ? 'unstudied' : 'studied';
}

function emptyCounts(): TopicCounts {
  return { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, total: 0 };
}

function addCard(counts: TopicCounts, cardState: TopicCardState): void {
  counts[cardState] += 1;
  counts.total += 1;
}

/** A topic while counting: its node, the topic it sits in, and its spellings by note count. */
interface TopicEntry {
  node: TopicNode;
  parentKey: string | undefined;
  spellings: Map<string, number>;
}

interface TagLevel {
  key: string;
  label: string;
  parentKey: string | undefined;
}

/**
 * A tag's topics, outermost first: `a::b` gives `a` and `a::b`. A level is skipped, and its
 * subtopics move up, when it could not be studied through the category filter or is no topic:
 * - a blank name (`a::`, which an import can bring in);
 * - a parent written with a space before the `::` (`a ::b`): the filter trims `a ` to `a`, which
 *   does not match that tag;
 * - `leech`.
 *
 * Keys are lowercased as a whole tag, like the filter's: a Greek final sigma depends on what follows.
 */
function tagLevels(tag: string): TagLevel[] {
  const text = normalizeTagText(tag);
  const keySegments = text.toLowerCase().split(TAG_HIERARCHY_SEPARATOR);
  const levels: TagLevel[] = [];
  for (const [i, segment] of text.split(TAG_HIERARCHY_SEPARATOR).entries()) {
    const label = segment.trim();
    const key = keySegments.slice(0, i + 1).join(TAG_HIERARCHY_SEPARATOR);
    if (!label || key !== key.trim() || key === LEECH_CATEGORY) continue;
    levels.push({ key, label, parentKey: levels.at(-1)?.key });
  }
  return levels;
}

/** The topics a note is in, parents included, and those of them it is in no subtopic of. */
interface NoteTopics {
  all: readonly TopicEntry[];
  own: readonly TopicEntry[];
}

const NO_TOPICS: NoteTopics = { all: [], own: [] };

/** One note's topics, each once. New ones are added to `entries`. */
function noteTopics(note: Note, entries: Map<string, TopicEntry>): NoteTopics {
  const found = new Set<TopicEntry>();
  for (const { key, label, parentKey } of note.tags.flatMap(tagLevels)) {
    let entry = entries.get(key);
    if (!entry) {
      const node: TopicNode = {
        key,
        label,
        counts: emptyCounts(),
        own: emptyCounts(),
        lastAnsweredAt: undefined,
        children: [],
      };
      entry = { node, parentKey, spellings: new Map() };
      entries.set(key, entry);
    }
    if (found.has(entry)) continue;
    found.add(entry);
    entry.spellings.set(label, (entry.spellings.get(label) ?? 0) + 1);
  }
  const all = [...found];
  const withSubtopic = new Set(all.map((entry) => entry.parentKey));
  return { all, own: all.filter(({ node }) => !withSubtopic.has(node.key)) };
}

/** The most used spelling (ties: code-unit order). */
function mostUsedSpelling(spellings: ReadonlyMap<string, number>): string {
  let best = '';
  let bestCount = 0;
  for (const [spelling, count] of spellings) {
    if (count > bestCount || (count === bestCount && compareCodeUnits(spelling, best) < 0)) {
      best = spelling;
      bestCount = count;
    }
  }
  return best;
}

/** Links the counted topics into a tree and returns the top level. Sorted keys sort every level. */
function buildTopicTree(entries: ReadonlyMap<string, TopicEntry>): TopicNode[] {
  const roots: TopicNode[] = [];
  const sorted = [...entries.values()].sort((a, b) => compareCodeUnits(a.node.key, b.node.key));
  for (const { node, parentKey, spellings } of sorted) {
    const parent = parentKey === undefined ? undefined : entries.get(parentKey);
    const name = mostUsedSpelling(spellings);
    node.label = parent && !/\p{L}/u.test(name) ? `${parent.node.label} ${name}` : name;
    (parent?.node.children ?? roots).push(node);
  }
  return roots;
}

/** Each card's latest practice answer (Unix ms). */
function lastPractisedAt(state: CollectionState): Map<string, number> {
  const latest = new Map<string, number>();
  // Records come oldest first, so the last one written for a card is its latest.
  for (const { cardId, practicedAt } of getPracticeRecords(state)) latest.set(cardId, practicedAt);
  return latest;
}

/** The later of two times, either of which may be missing. */
function latestOf(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  return Math.max(a, b);
}

/** A deck's words, those without a studyable card included, so that each keeps its place. */
function deckWords(state: CollectionState, deckId: string): Map<string, SectionWord> {
  const words = new Map<string, SectionWord>();
  for (const note of state.notes.values()) {
    if (note.deck_id !== deckId || note.archived) continue;
    words.set(note.id, { note, counts: emptyCounts(), lastAnsweredAt: undefined });
  }
  return words;
}

/** Counts one card in a topic or word that holds it. */
function countIn(
  place: Pick<TopicNode, 'counts' | 'lastAnsweredAt'>,
  cardState: TopicCardState,
  answeredAt: number | undefined,
): void {
  addCard(place.counts, cardState);
  place.lastAnsweredAt = latestOf(place.lastAnsweredAt, answeredAt);
}

function sharedHanja(
  state: CollectionState,
  deckId: string,
  words: Iterable<SectionWord>,
): TopicNode[] {
  const deck = state.decks.get(deckId);
  if (!deck || normalizeLanguage(deck.language) !== 'ko') return [];
  return hanjaGroups(words, state.noteTypes.get(deck.note_type_id));
}

/** One deck's topics as a tree, with the cards of each counted by state. */
export function computeDeckTopicProgress(
  state: CollectionState,
  deckId: string,
): DeckTopicProgress {
  const suspended = listSuspendedCardIds(state.fieldHlcs);
  const { cards } = resolveStatsScope(state, {
    deckIds: [deckId],
    includeCard: (card) => card.empty !== true && !suspended.has(card.id),
  });

  const counts = emptyCounts();
  const noTopic = emptyCounts();
  const entries = new Map<string, TopicEntry>();
  const topicsByNote = new Map<string, NoteTopics>();
  const words = deckWords(state, deckId);
  const practisedAt = lastPractisedAt(state);
  for (const card of cards) {
    let topics = topicsByNote.get(card.note_id);
    if (!topics) {
      const note = state.notes.get(card.note_id);
      topics = note ? noteTopics(note, entries) : NO_TOPICS;
      topicsByNote.set(card.note_id, topics);
    }
    const cardState = classifyTopicCard(card.schedule);
    addCard(counts, cardState);
    if (topics.all.length === 0) addCard(noTopic, cardState);
    const answeredAt = latestOf(card.last_reviewed_at, practisedAt.get(card.id));
    const word = words.get(card.note_id);
    if (word) countIn(word, cardState, answeredAt);
    for (const { node } of topics.own) addCard(node.own, cardState);
    for (const { node } of topics.all) countIn(node, cardState, answeredAt);
  }
  return {
    counts,
    topics: buildTopicTree(entries),
    noTopic,
    sections: deckSections(words.values()),
    hanja: sharedHanja(state, deckId, words.values()),
  };
}
