/**
 * The tags of the Korean starter deck: `Topic::…`, `Level::…` and `POS::…`, so the deck map can be
 * grouped by each. `buildKoreanNotes` tags a note with its NIKL level and parts of speech; the
 * releases up to 1.4.0 shipped those tags as they were.
 */

/** The topics `content/starters/ko-topics.json` may use. */
export const KO_TOPICS = new Set([
  'Animals',
  'Basic words',
  'Body & feelings',
  'Clothes & shopping',
  'Everyday actions',
  'Food & drink',
  'Greetings & talking',
  'Numbers',
  'People & life',
  'Places & travel',
  'School & work',
  'Time & dates',
]);

/** NIKL's level and parts of speech (`NIKL_POS`) → the deck's tag. */
export const KO_TAG_RENAMES = new Map([
  ['nikl-a', 'Level::Beginner'],
  ['noun', 'POS::Noun'],
  ['dependent-noun', 'POS::Noun'],
  ['proper-noun', 'POS::Noun'],
  ['pronoun', 'POS::Noun'],
  ['numeral', 'POS::Number'],
  ['verb', 'POS::Verb'],
  ['adjective', 'POS::Adjective'],
  ['determiner', 'POS::Other'],
  ['adverb', 'POS::Other'],
  ['interjection', 'POS::Other'],
]);

/** What is wrong with one note's topic, or undefined when it holds. */
function topicProblem(note, entry) {
  const { word } = note.fields;
  if (entry === undefined) return `no topic for "${word}"`;
  if (entry.word !== word) return `written for "${entry.word}", but the note is "${word}"`;
  if (!KO_TOPICS.has(entry.topic)) return `"${entry.topic}" is not one of the topics`;
  return undefined;
}

/**
 * Gives every note its final tags, from its NIKL tags and `topics` (`{ [noteKey]: { word, topic } }`),
 * and returns the tags it had before (`{ [noteKey]: tags }`), which the upgrade of older decks looks
 * for. Throws, naming each entry, when a note has no topic, or a topic names no note, another word
 * or an unknown topic.
 */
export function applyKoreanTags(notes, topics) {
  const keys = new Set(notes.map((n) => n.key));
  const problems = [
    ...notes.flatMap((note) => {
      const problem = topicProblem(note, topics[note.key]);
      return problem === undefined ? [] : [`${note.key}: ${problem}`];
    }),
    ...Object.keys(topics)
      .filter((key) => !keys.has(key))
      .map((key) => `${key}: not in the deck`),
  ];
  if (problems.length > 0) throw new Error(`Korean topics:\n  ${problems.join('\n  ')}`);
  const before = {};
  for (const note of notes) {
    before[note.key] = note.tags;
    const tags = note.tags.map((tag) => {
      const next = KO_TAG_RENAMES.get(tag);
      if (next === undefined) throw new Error(`${note.key}: no new tag for "${tag}"`);
      return next;
    });
    note.tags = [...new Set([`Topic::${topics[note.key].topic}`, ...tags])];
  }
  return before;
}
