import { compareCodeUnits } from '../compare.ts';
import { noteField } from '../model/note-fields.ts';
import type { Note, NoteType } from '../model/types.ts';
import { stripRichText } from '../parsers/rich-text.ts';
import { stripRuby } from '../parsers/ruby.ts';
import {
  duplicateHanjaField,
  duplicateKeyField,
  noteHanja,
  noteKeyText,
} from '../tags/duplicates.ts';
import { sumWordCounts, latestWordAnswer, type SectionWord } from './deck-sections.ts';
import type { TopicNode } from './topics.ts';

/**
 * A Korean deck's words by the Hanja they share: 학교 (學校) and 학생 (學生) through 學. Like a
 * section of the deck, a character is a {@link TopicNode} with the notes it holds in place of a
 * tag. A word is in the group of each of its characters.
 */

/** Key of the "Hanja" grouping, and the start of each character's. No tag key starts with a space. */
export const HANJA_KEY = ' hanja';

/** Words that must share a character before it is a group. */
export const HANJA_MIN_WORDS = 3;

const HANGUL_SYLLABLES = /[\uac00-\ud7a3]/gu;
/** Repeats the character before it, so it is none itself. */
const ITERATION_MARK = '々';

interface HanjaGroup {
  words: SectionWord[];
  /** How the character is read in those words, by word count. */
  readings: Map<string, number>;
}

/** The most common reading (ties: code-unit order), or undefined when no word shows one. */
function commonReading(readings: ReadonlyMap<string, number>): string | undefined {
  return [...readings].sort(([a, n], [b, m]) => m - n || compareCodeUnits(a, b))[0]?.[0];
}

const MEANING_KEYS = new Set(['meaning', 'translation', 'explanation', 'definition']);

/**
 * A Korean note as one line of a word list, without markup. A note type from elsewhere may call its
 * meaning anything (English, Back), so the first text field that is neither word nor Hanja serves.
 */
export function wordAndMeaning(
  note: Note,
  noteType: NoteType | undefined,
): { word: string; meaning: string } {
  const taken = [duplicateKeyField(noteType), duplicateHanjaField(noteType)];
  const rest = (noteType?.fields ?? []).filter((f) => f.kind === 'text' && !taken.includes(f.key));
  const field = rest.find((f) => MEANING_KEYS.has(f.key)) ?? rest[0];
  const meaning = field ? (noteField(note, field.key) ?? '') : '';
  return {
    word: noteKeyText(note, noteType, 'ko'),
    meaning: stripRuby(stripRichText(meaning)),
  };
}

/** The Hangul of a word: of its key field, else (a word written in Hanja) of its Hanja field. */
function hangulSyllables(note: Note, noteType: NoteType | undefined): readonly string[] {
  const inKey = noteKeyText(note, noteType, 'ko').match(HANGUL_SYLLABLES);
  const field = duplicateHanjaField(noteType);
  if (inKey || field === undefined) return inKey ?? [];
  return (noteField(note, field) ?? '').match(HANGUL_SYLLABLES) ?? [];
}

/** A word's Hanja, each once, with the reading its Hangul shows for it. */
function readCharacters(
  { note }: SectionWord,
  noteType: NoteType | undefined,
): Map<string, string | undefined> {
  const characters = [...noteHanja(note, noteType)];
  const found = new Map<string, string | undefined>();
  if (characters.length === 0) return found;
  const syllables = hangulSyllables(note, noteType);
  const readable = syllables.length === characters.length;
  for (const [i, character] of characters.entries()) {
    if (character === ITERATION_MARK || found.has(character)) continue;
    found.set(character, readable ? syllables[i] : undefined);
  }
  return found;
}

function groupNode(character: string, { words, readings }: HanjaGroup): TopicNode {
  const inOrder = words.toSorted(
    (a, b) => a.note.created_order - b.note.created_order || compareCodeUnits(a.note.id, b.note.id),
  );
  const counts = sumWordCounts(inOrder);
  const reading = commonReading(readings);
  return {
    key: `${HANJA_KEY}::${character}`,
    label: reading === undefined ? character : `${character} ${reading}`,
    counts,
    own: counts,
    lastAnsweredAt: latestWordAnswer(inOrder),
    children: [],
    noteIds: inOrder.map(({ note }) => note.id),
  };
}

/**
 * The characters that {@link HANJA_MIN_WORDS} or more of `words` share, sorted by character. Words
 * without a studyable card are left out.
 *
 * A character is labelled with its reading (學 학). That is read off the words themselves, where
 * the Hangul has one syllable per character, so 工夫 in 공부하다 gives none.
 */
export function hanjaGroups(
  words: Iterable<SectionWord>,
  noteType: NoteType | undefined,
): TopicNode[] {
  const groups = new Map<string, HanjaGroup>();
  for (const word of words) {
    if (word.counts.total === 0) continue;
    for (const [character, reading] of readCharacters(word, noteType)) {
      const group: HanjaGroup = groups.get(character) ?? { words: [], readings: new Map() };
      groups.set(character, group);
      group.words.push(word);
      if (reading) group.readings.set(reading, (group.readings.get(reading) ?? 0) + 1);
    }
  }
  return [...groups]
    .filter(([, group]) => group.words.length >= HANJA_MIN_WORDS)
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([character, group]) => groupNode(character, group));
}
