import { compareCodeUnits } from '../compare.ts';
import type { Note } from '../model/types.ts';
import type { TopicCounts, TopicNode } from './topics.ts';

/**
 * A deck's words in its own order, cut into sections, so that a deck without tags has a map too.
 * A section is a {@link TopicNode} like a topic, with the notes it holds in place of a tag.
 */

/**
 * Key of the "Deck order" grouping, and the start of every section's key. No tag can have it: tags
 * are trimmed, so no topic key starts with a space.
 */
export const DECK_ORDER_KEY = ' deck-order';

/** Whether this is a section of the deck, not a topic or a shared character. */
export const isDeckSection = ({ key }: Pick<TopicNode, 'key'>): boolean =>
  key.startsWith(DECK_ORDER_KEY);

/** Words per section, smallest first. A larger one is divided into sections of the size before. */
export const SECTION_SIZES = [25, 100, 500, 2_500, 10_000] as const;

/** Most sections on one level; a deck with more gets the next larger size. */
export const MAX_SECTIONS = 12;

/** One word (note) of the deck: how its studyable cards are doing. */
export interface SectionWord {
  note: Note;
  counts: TopicCounts;
  lastAnsweredAt: number | undefined;
}

/** The cards of `words` by state. */
export function sumWordCounts(words: readonly SectionWord[]): TopicCounts {
  const sum = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, total: 0 };
  for (const { counts } of words) {
    sum.unstudied += counts.unstudied;
    sum.studied += counts.studied;
    sum.mastered += counts.mastered;
    sum.needsWork += counts.needsWork;
    sum.total += counts.total;
  }
  return sum;
}

/** When a card of `words` was last answered, `undefined` when none ever was. */
export function latestWordAnswer(words: readonly SectionWord[]): number | undefined {
  let latest: number | undefined;
  for (const { lastAnsweredAt } of words) {
    if (lastAnsweredAt !== undefined && lastAnsweredAt > (latest ?? -Infinity)) {
      latest = lastAnsweredAt;
    }
  }
  return latest;
}

/** `words` in sections of `SECTION_SIZES[sizeIndex]`; `offset` words of the deck come before them. */
function cutSections(
  words: readonly SectionWord[],
  sizeIndex: number,
  offset: number,
): TopicNode[] {
  const size = SECTION_SIZES[sizeIndex];
  // One section would only repeat what holds it.
  if (size === undefined || words.length <= size) return [];
  const sections: TopicNode[] = [];
  for (let start = 0; start < words.length; start += size) {
    const inside = words.slice(start, start + size);
    const first = offset + start + 1;
    const last = offset + start + inside.length;
    const children = cutSections(inside, sizeIndex - 1, offset + start);
    const counts = sumWordCounts(inside);
    if (counts.total === 0) continue;
    sections.push({
      key: `${DECK_ORDER_KEY}::${size}::${first}`,
      label: first === last ? `Word ${first}` : `Words ${first}–${last}`,
      counts,
      own: children.length > 0 ? sumWordCounts([]) : counts,
      lastAnsweredAt: latestWordAnswer(inside),
      children,
      noteIds: inside.map(({ note }) => note.id),
    });
  }
  return sections;
}

/**
 * The deck's sections, in deck order: the order of the import, which is also the order new words
 * are studied in. None when all its words fit in one.
 *
 * `words` is every word of the deck, suspended ones too, so suspending one doesn't move the others
 * into another section. A section with nothing left to study is left out.
 */
export function deckSections(words: Iterable<SectionWord>): TopicNode[] {
  const sorted = [...words].sort(
    (a, b) => a.note.created_order - b.note.created_order || compareCodeUnits(a.note.id, b.note.id),
  );
  const fits = SECTION_SIZES.findIndex((size) => sorted.length <= size * MAX_SECTIONS);
  return cutSections(sorted, fits < 0 ? SECTION_SIZES.length - 1 : fits, 0);
}
