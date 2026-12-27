/**
 * The sound of each Korean starter word in English letters (Revised Romanization of Korean, the
 * South Korean standard of 2000), as the word is spoken rather than letter by letter: 십육 is
 * "simnyuk", 못하다 is "motada".
 *
 * The spellings are written by hand in `content/starters/ko-romanization.json`, and `romanize`
 * works each one out again from the standard's sound rules. The build fails when the two differ,
 * unless the entry says why (`exception`), so a typo never reaches a card. Pure: no I/O.
 */

const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const INITIAL_LETTERS = {
  ㄱ: 'g',
  ㄲ: 'kk',
  ㄴ: 'n',
  ㄷ: 'd',
  ㄸ: 'tt',
  ㄹ: 'r',
  ㅁ: 'm',
  ㅂ: 'b',
  ㅃ: 'pp',
  ㅅ: 's',
  ㅆ: 'ss',
  ㅇ: '',
  ㅈ: 'j',
  ㅉ: 'jj',
  ㅊ: 'ch',
  ㅋ: 'k',
  ㅌ: 't',
  ㅍ: 'p',
  ㅎ: 'h',
};
const VOWELS = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split(' ');
const FINALS = [
  '',
  ...'ㄱ ㄲ ㄳ ㄴ ㄵ ㄶ ㄷ ㄹ ㄺ ㄻ ㄼ ㄽ ㄾ ㄿ ㅀ ㅁ ㅂ ㅄ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ'.split(' '),
];
const VOWEL_I = VOWELS.indexOf('i');

/** Two-letter finals: what stays in the syllable, and what moves to a following vowel. */
const CLUSTERS = {
  ㄳ: ['ㄱ', 'ㅅ'],
  ㄵ: ['ㄴ', 'ㅈ'],
  ㄶ: ['ㄴ', 'ㅎ'],
  ㄺ: ['ㄹ', 'ㄱ'],
  ㄻ: ['ㄹ', 'ㅁ'],
  ㄼ: ['ㄹ', 'ㅂ'],
  ㄽ: ['ㄹ', 'ㅅ'],
  ㄾ: ['ㄹ', 'ㅌ'],
  ㄿ: ['ㄹ', 'ㅍ'],
  ㅀ: ['ㄹ', 'ㅎ'],
  ㅄ: ['ㅂ', 'ㅅ'],
};

/** The sound a final has at the end of a word or before a consonant. */
const CLOSED = Object.fromEntries(
  Object.entries({
    k: 'ㄱㄲㅋㄳㄺ',
    n: 'ㄴㄵㄶ',
    t: 'ㄷㅅㅆㅈㅊㅌㅎ',
    l: 'ㄹㄼㄽㄾㅀ',
    m: 'ㅁㄻ',
    p: 'ㅂㅍㅄㄿ',
    ng: 'ㅇ',
  }).flatMap(([sound, finals]) => [...finals].map((f) => [f, sound])),
);

const NASAL = { k: 'ng', t: 'n', p: 'm' };
const ASPIRATED = { ㄱ: 'k', ㄷ: 't', ㅂ: 'p', ㅈ: 'ch' };

function syllables(word) {
  return [...word].map((ch) => {
    const n = ch.codePointAt(0) - 0xac00;
    if (n < 0 || n >= 11172) throw new Error(`not a Hangul syllable: ${ch} in ${word}`);
    return {
      initial: INITIALS[Math.floor(n / 588)],
      vowel: Math.floor((n % 588) / 28),
      final: FINALS[n % 28],
    };
  });
}

/** A final before a syllable that starts with a vowel: it is spoken as that syllable's start. */
function beforeVowel(final, vowel) {
  if (final === '') return ['', ''];
  if (final === 'ㅇ') return ['ng', ''];
  if (final === 'ㅎ') return ['', ''];
  const [stays, moves] = CLUSTERS[final] ?? ['', final];
  if (moves === 'ㅎ') return ['', INITIAL_LETTERS[stays]];
  const left = stays === '' ? '' : CLOSED[stays];
  if (vowel === VOWEL_I && moves === 'ㄷ') return [left, 'j'];
  if (vowel === VOWEL_I && moves === 'ㅌ') return [left, 'ch'];
  return [left, INITIAL_LETTERS[moves]];
}

/** A final before a syllable that starts with ㅎ. */
function beforeH(final, vowel, isNoun) {
  if (final === '') return ['', 'h'];
  const [stays, last] = CLUSTERS[final] ?? ['', final];
  const left = stays === '' ? '' : CLOSED[stays];
  // The standard keeps the h of a noun visible (묵호 "Mukho") and joins it elsewhere.
  if (isNoun && NASAL[CLOSED[final]] !== undefined) return [CLOSED[final], 'h'];
  if (last === 'ㄷ' && vowel === VOWEL_I) return [left, 'ch'];
  if (last === 'ㅅ') return [left, 't'];
  if (ASPIRATED[last] !== undefined) return [left, ASPIRATED[last]];
  return [CLOSED[final], 'h'];
}

/** The letters of a final and of the initial after it, with the sound changes between them. */
function join(final, next, isNoun) {
  const { initial, vowel } = next;
  if (initial === 'ㅇ') return beforeVowel(final, vowel);
  if (initial === 'ㅎ') return beforeH(final, vowel, isNoun);
  if (final === '') return ['', INITIAL_LETTERS[initial]];
  if ('ㄴㄹㅁ'.includes(initial)) return beforeNasalOrL(CLOSED[final], initial);
  if (final === 'ㅎ' || CLUSTERS[final]?.[1] === 'ㅎ') {
    const left = final === 'ㅎ' ? '' : CLOSED[final];
    return [left, ASPIRATED[initial] ?? INITIAL_LETTERS[initial]];
  }
  return [CLOSED[final], INITIAL_LETTERS[initial]];
}

/** A final's sound before ㄴ, ㅁ or ㄹ: a stop turns nasal, and ㄴ beside ㄹ becomes "ll". */
function beforeNasalOrL(sound, initial) {
  if (initial === 'ㄹ' && 'ln'.includes(sound)) return ['l', 'l'];
  if (initial === 'ㄴ' && sound === 'l') return ['l', 'l'];
  return [NASAL[sound] ?? sound, initial === 'ㅁ' ? 'm' : 'n'];
}

/**
 * The Revised Romanization of one Hangul word by the regular sound rules: linking, nasals,
 * ㄴ+ㄹ, ㄷ/ㅌ before 이, and ㅎ joining a stop (kept apart in a noun). Tense consonants that
 * spelling does not show are not written, as the standard says. It knows nothing of the irregular
 * sounds of single words (an added ㄴ in 십육): those are the entries with an `exception`.
 */
export function romanize(word, { isNoun = false } = {}) {
  const list = syllables(word);
  let out = '';
  let start = INITIAL_LETTERS[list[0].initial];
  list.forEach((syllable, i) => {
    out += start + VOWELS[syllable.vowel];
    const next = list[i + 1];
    if (next === undefined) {
      out += syllable.final === '' ? '' : CLOSED[syllable.final];
      return;
    }
    const [end, following] = join(syllable.final, next, isNoun);
    out += end;
    start = following;
  });
  return out;
}

/**
 * The checked sound of every note: `{ [noteKey]: { word, sound } }`, in deck order. `spellings`
 * maps a note key to `{ word, sound, exception? }`. Throws, naming each entry, when a note has no
 * spelling, a spelling names no note or another word, or it differs from `romanize` without an
 * `exception` that says why.
 */
export function checkedSounds(notes, spellings) {
  const keys = new Set(notes.map((n) => n.key));
  const problems = [
    ...notes.flatMap((note) => {
      const problem = spellingProblem(note, spellings[note.key]);
      return problem === undefined ? [] : [`${note.key}: ${problem}`];
    }),
    ...Object.keys(spellings)
      .filter((key) => !keys.has(key))
      .map((key) => `${key}: not in the deck`),
  ];
  if (problems.length > 0) throw new Error(`Korean spellings:\n  ${problems.join('\n  ')}`);
  return Object.fromEntries(
    notes.map(({ key, fields }) => [key, { word: fields.word, sound: spellings[key].sound }]),
  );
}

/** What is wrong with one note's spelling, or undefined when it holds. */
function spellingProblem(note, entry) {
  const { word } = note.fields;
  if (entry === undefined) return `no spelling for "${word}"`;
  if (entry.word !== word) return `written for "${entry.word}", but the note is "${word}"`;
  if (!/^[a-z]+$/.test(entry.sound)) return `"${entry.sound}" is not a-z`;
  const byRule = romanize(word, { isNoun: note.tags.includes('noun') });
  if (entry.exception === undefined && entry.sound !== byRule) {
    return `"${word}" is "${entry.sound}", but the rules give "${byRule}"`;
  }
  if (entry.exception !== undefined && entry.sound === byRule) {
    return `"${word}" needs no exception, the rules give "${byRule}"`;
  }
  return undefined;
}
