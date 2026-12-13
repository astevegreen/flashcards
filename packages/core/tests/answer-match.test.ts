import { describe, expect, it } from 'vitest';
import {
  computeCharDiff,
  convertJaRomajiLive,
  expandAnswerCandidates,
  matchTypedAnswer,
} from '../src/study/answer-match.ts';

describe('Typed-answer matching engine (§5.2)', () => {
  it('handles universal normalization: NFKC, trim, spaces, case, punctuation, alternates, optional segments', () => {
    const r1 = matchTypedAnswer('  HELLO,   World!! ', 'hello world', { lang: 'en' });
    expect(r1.correct).toBe(true);
    expect(r1.suggestedRating).toBe(3);

    // Full-width ASCII -> NFKC
    const r2 = matchTypedAnswer('ＳＣＨＯＯＬ', 'school', { lang: 'en' });
    expect(r2.correct).toBe(true);

    // Contractions / apostrophes ignored without splitting into two words
    expect(matchTypedAnswer('dont', "don't", { lang: 'en' }).correct).toBe(true);
    expect(matchTypedAnswer('its', "it's", { lang: 'en' }).correct).toBe(true);

    // Alternate answers with ; and |
    expect(matchTypedAnswer('appointment', 'promise; appointment', { lang: 'en' }).correct).toBe(
      true,
    );
    expect(matchTypedAnswer('journey', 'trip | journey', { lang: 'en' }).correct).toBe(true);

    // Optional (...) and （…） segments
    expect(matchTypedAnswer('study', '(to) study', { lang: 'en' }).correct).toBe(true);
    expect(matchTypedAnswer('to study', '(to) study', { lang: 'en' }).correct).toBe(true);
    expect(matchTypedAnswer('study', '（to） study', { lang: 'en' }).correct).toBe(true);

    // Incorrect answer suggests Again (1)
    const wrong = matchTypedAnswer('scool', 'school', { lang: 'en' });
    expect(wrong.correct).toBe(false);
    expect(wrong.suggestedRating).toBe(1);
    expect(wrong.diff).toEqual([
      { op: 'equal', text: 'sc' },
      { op: 'delete', text: 'h' },
      { op: 'equal', text: 'ool' },
    ]);
  });

  it('handles Japanese romaji -> kana, live IME mode, and hiragana/katakana toggle', () => {
    // Romaji input matches hiragana expected
    expect(matchTypedAnswer('tabemasu', 'たべます', { lang: 'ja' }).correct).toBe(true);
    expect(matchTypedAnswer('benkyou', 'べんきょう', { lang: 'ja' }).correct).toBe(true);

    // Live IME conversion keeps trailing single 'n' pending
    expect(convertJaRomajiLive('nihon')).toBe('にほn');
    expect(convertJaRomajiLive('nihonn')).toBe('にほん');
    expect(convertJaRomajiLive('tabemasu')).toBe('たべます');

    // Hiragana <-> Katakana equivalence toggle (including katakana long vowel mark `ー`)
    expect(
      matchTypedAnswer('かたかな', 'カタカナ', { lang: 'ja', jaKanaEquivalent: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('katakana', 'カタカナ', { lang: 'ja', jaKanaEquivalent: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('らーめん', 'ラーメン', { lang: 'ja', jaKanaEquivalent: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('ra-men', 'ラーメン', { lang: 'ja', jaKanaEquivalent: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('ko-hi-', 'コーヒー', { lang: 'ja', jaKanaEquivalent: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('かたかな', 'カタカナ', { lang: 'ja', jaKanaEquivalent: false }).correct,
    ).toBe(false);
    expect(
      matchTypedAnswer('カタカナ', 'カタカナ', { lang: 'ja', jaKanaEquivalent: false }).correct,
    ).toBe(true);

    // Strips ruby annotations from expected field automatically
    expect(matchTypedAnswer('日本', '日本[にほん]', { lang: 'ja' }).correct).toBe(true);
  });

  it('handles Mandarin tone marks <-> tone numbers, umlauts, and ignore-tones toggle', () => {
    expect(matchTypedAnswer('ni3 hao3', 'nǐ hǎo', { lang: 'zh-Latn-pinyin' }).correct).toBe(true);
    expect(matchTypedAnswer('nǐ hǎo', 'ni3 hao3', { lang: 'zh-Latn-pinyin' }).correct).toBe(true);
    expect(matchTypedAnswer('ni3hao3', 'nǐ hǎo', { lang: 'zh-Latn-pinyin' }).correct).toBe(true);
    expect(matchTypedAnswer('lv4', 'lǜ', { lang: 'zh-Latn-pinyin' }).correct).toBe(true);
    expect(matchTypedAnswer('nu:3', 'nǚ', { lang: 'zh-Latn-pinyin' }).correct).toBe(true);

    // Wrong tone fails by default
    expect(
      matchTypedAnswer('ni2 hao3', 'nǐ hǎo', { lang: 'zh-Latn-pinyin', zhIgnoreTones: false })
        .correct,
    ).toBe(false);

    // Ignore-tones toggle accepts toneless / different-tone pinyin while preserving ü vs u
    expect(
      matchTypedAnswer('ni hao', 'nǐ hǎo', { lang: 'zh-Latn-pinyin', zhIgnoreTones: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('lv', 'lǜ', { lang: 'zh-Latn-pinyin', zhIgnoreTones: true }).correct,
    ).toBe(true);
    expect(
      matchTypedAnswer('lu', 'lǜ', { lang: 'zh-Latn-pinyin', zhIgnoreTones: true }).correct,
    ).toBe(false);
  });

  it('handles Korean composed vs decomposed Hangul Jamo NFC equivalence', () => {
    const composed = '한글';
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);

    expect(matchTypedAnswer(decomposed, composed, { lang: 'ko' }).correct).toBe(true);
    expect(matchTypedAnswer(composed, decomposed, { lang: 'ko' }).correct).toBe(true);
  });

  it('produces accurate character-level diff ops for insertions, deletions, and substitutions', () => {
    const diff = computeCharDiff('学校', '学好校');
    expect(diff).toEqual([
      { op: 'equal', text: '学' },
      { op: 'insert', text: '好' },
      { op: 'equal', text: '校' },
    ]);
  });
});

type Verdict = 'right' | 'spacing' | 'wrong';

/** [expected, typed, lang, verdict]; `spacing` = correct with the "spacing differs" note. */
const LENIENCY_CASES: ReadonlyArray<readonly [string, string, string, Verdict]> = [
  // LE-01: comma, slash and 、 list parts, and the leading to/a/an/the (RF4 cases)
  ['to eat', 'eat', 'en', 'right'],
  ['eat', 'to eat', 'en', 'right'],
  ['eat, consume', 'eat', 'en', 'right'],
  ['eat, consume', 'consume', 'en', 'right'],
  ['eat, consume', 'eat, consume', 'en', 'right'],
  ['eat / consume', 'eat', 'en', 'right'],
  ['eat; consume', 'eat', 'en', 'right'],
  ['a book / the book', 'book', 'en', 'right'],
  ['an apple', 'apple', 'en', 'right'],
  ['he/she', 'he', 'en', 'right'],
  ['he/she', 'she', 'en', 'right'],
  ['to go (somewhere)', 'to go', 'en', 'right'],
  ['to go (somewhere)', 'go', 'en', 'right'],
  ['食べる；食う', '食べる', 'ja', 'right'],
  ['食べる；食う', '食う', 'ja', 'right'],
  ['trip ｜ journey', 'journey', 'en', 'right'],
  ['飲む、吸う', '吸う', 'ja', 'right'],
  ['indeed, yes, right; to be; demonstrative pronoun, this, that', 'yes', 'zh', 'right'],
  ['indeed, yes, right; to be; demonstrative pronoun, this, that', 'be', 'zh', 'right'],
  ['indeed, yes, right; to be; demonstrative pronoun, this, that', 'this', 'zh', 'right'],
  ['to do (something, perform an action)', 'do', 'ko', 'right'],
  ['to see; to look at; to watch; to read', 'watch', 'ko', 'right'],
  ['the book', 'book', 'ko', 'right'],
  ['divide; small unit of time etc.', 'divide', 'zh', 'right'],
  // LE-14: Latin text in a ja field stays Latin
  ['to eat', 'eat', 'ja', 'right'],
  ['eat, consume', 'consume', 'ja', 'right'],
  // LE-02: spacing in ko, ja and zh is accepted with a note
  ['공부하다', '공부 하다', 'ko', 'spacing'],
  ['공부 하다', '공부하다', 'ko', 'spacing'],
  ['你好', '你 好', 'zh', 'spacing'],
  ['日本語', '日本 語', 'ja', 'spacing'],
  ['nǐ hǎo', 'ni3hao3', 'zh-Latn-pinyin', 'right'],
  // LE-03: Japanese long vowels and macrons
  ['コーヒー', 'koohii', 'ja', 'right'],
  ['コーヒー', 'こおひい', 'ja', 'right'],
  ['コーヒー', 'こうひい', 'ja', 'right'],
  ['コーヒー', 'kōhī', 'ja', 'right'],
  ['コーヒー', 'ko-hi-', 'ja', 'right'],
  ['コーヒー', 'こーひー', 'ja', 'right'],
  ['ラーメン', 'raamen', 'ja', 'right'],
  ['ラーメン', 'らあめん', 'ja', 'right'],
  ['ビール', 'biiru', 'ja', 'right'],
  ['ノート', 'nooto', 'ja', 'right'],
  ['ノート', 'nouto', 'ja', 'right'],
  ['がっこう', 'gakkō', 'ja', 'right'],
  ['がっこう', 'gakkou', 'ja', 'right'],
  ['せんせい', 'sensee', 'ja', 'right'],
  ['とうきょう', 'tōkyō', 'ja', 'right'],
  // Clearly wrong answers still fail
  ['to eat', 'drink', 'en', 'wrong'],
  ['eat, consume', 'eats', 'en', 'wrong'],
  ['he/she', 'it', 'en', 'wrong'],
  ['the book', 'the', 'en', 'wrong'],
  ['1,000', '1', 'en', 'wrong'],
  ['1/2', '2', 'en', 'wrong'],
  ['Yes, I do.', 'yes', 'en', 'wrong'],
  ['Wait, what?', 'wait', 'en', 'wrong'],
  ['an apple', 'an', 'en', 'wrong'],
  ['an apple', 'apple', 'ko', 'wrong'],
  ['to do (something, perform an action)', 'perform an action', 'ko', 'wrong'],
  ['공부하다', '공부', 'ko', 'wrong'],
  ['你好', '你们 好', 'zh', 'wrong'],
  ['ice cream', 'icecream', 'en', 'wrong'],
  ['ice cream', 'icecream', 'ko', 'wrong'],
  ['コーヒー', 'kohi', 'ja', 'wrong'],
  ['ビール', 'biru', 'ja', 'wrong'],
  ['おばあさん', 'obasan', 'ja', 'wrong'],
  // F4: the article drop is English-only; "a" and "an" are Mandarin syllables (阿姨 a yi)
  ['a dog', 'dog', 'en', 'right'],
  ['dog', 'a dog', 'en', 'right'],
  ['yi', 'a yi', 'zh-Latn-pinyin', 'wrong'],
  ['a yi', 'yi', 'zh-Latn-pinyin', 'wrong'],
  ['yi', 'a yi', 'zh', 'wrong'],
  ['a yi', 'yi', 'zh-Hans', 'wrong'],
  ['an', 'an quan', 'zh-Latn-pinyin', 'wrong'],
  ['a yi', 'a yi', 'zh-Latn-pinyin', 'right'],
  ['ā yí', 'ā yí', 'zh-Latn-pinyin', 'right'],
  ['ā yí', 'a1 yi2', 'zh-Latn-pinyin', 'right'],
  ['ā yí', 'āyí', 'zh-Latn-pinyin', 'right'],
  ['a yi', 'ayi', 'zh', 'right'],
  ['阿姨[ā yí]', '阿姨', 'zh-Hans', 'right'],
  ['阿姨[ā yí]', 'a1 yi2', 'zh-Hans', 'right'],
  ['阿姨[ā yí]', 'yi2', 'zh-Hans', 'wrong'],
  ['to be', 'be', 'zh-Latn-pinyin', 'wrong'],
];

describe('typed-answer leniency (LE-01, LE-02, LE-03, LE-14)', () => {
  it.each(LENIENCY_CASES)('%s <- %s (%s): %s', (expected, typed, lang, verdict) => {
    const result = matchTypedAnswer(typed, expected, { lang });
    expect(result.correct).toBe(verdict !== 'wrong');
    expect(result.suggestedRating).toBe(verdict === 'wrong' ? 1 : 3);
    expect(result.note).toBe(verdict === 'spacing' ? 'spacing' : undefined);
  });

  it('keeps the whole alternate first, so the expected answer shown is the full gloss', () => {
    expect(expandAnswerCandidates('eat, consume; devour')).toEqual([
      'eat, consume',
      'devour',
      'eat',
      'consume',
    ]);
    expect(expandAnswerCandidates('Yes, I do.')).toEqual(['Yes, I do.']);
    expect(matchTypedAnswer('drink', 'eat, consume', { lang: 'en' }).matchedCandidate).toBe('eat');
  });

  it('shows where the spaces differ, and keeps Latin text in a ja field out of kana', () => {
    expect(matchTypedAnswer('공부 하다', '공부하다', { lang: 'ko' }).diff).toEqual([
      { op: 'equal', text: '공부' },
      { op: 'insert', text: ' ' },
      { op: 'equal', text: '하다' },
    ]);
    const latin = matchTypedAnswer('drink', 'to eat', { lang: 'ja' });
    expect(latin.correct).toBe(false);
    expect(latin.normalizedExpected).toBe('to eat');
    expect(latin.normalizedInput).toBe('drink');
  });

  it('never drops a leading "a" syllable from pinyin, even with tones ignored (F4)', () => {
    const toneless = { zhIgnoreTones: true };
    expect(matchTypedAnswer('yi', 'ā yí', { lang: 'zh-Latn-pinyin', ...toneless }).correct).toBe(
      false,
    );
    expect(matchTypedAnswer('yi', '阿姨[ā yí]', { lang: 'zh-Hans', ...toneless }).correct).toBe(
      false,
    );
    expect(matchTypedAnswer('a yi', '阿姨[ā yí]', { lang: 'zh-Hans', ...toneless }).correct).toBe(
      true,
    );
    expect(matchTypedAnswer('a yi', 'ā yí', { lang: 'zh-Latn-pinyin', ...toneless }).correct).toBe(
      true,
    );
  });

  it('keeps hiragana and katakana apart when equivalence is off, long vowels still folded', () => {
    const off = { lang: 'ja', jaKanaEquivalent: false };
    expect(matchTypedAnswer('コオヒイ', 'コーヒー', off).correct).toBe(true);
    expect(matchTypedAnswer('こーひー', 'コーヒー', off).correct).toBe(false);
  });
});

describe('closest miss with empty-normalizing alternates', () => {
  it('diffs a wrong answer against the real alternate, not an empty first one', () => {
    const r = matchTypedAnswer('scool', '!!; school', { lang: 'en' });
    expect(r.correct).toBe(false);
    expect(r.normalizedExpected).toBe('school');
    expect(r.matchedCandidate).toBe('school');
    expect(r.diff).toEqual([
      { op: 'equal', text: 'sc' },
      { op: 'delete', text: 'h' },
      { op: 'equal', text: 'ool' },
    ]);
  });

  it('keeps the first candidate when every alternate normalizes to empty', () => {
    const r = matchTypedAnswer('scool', '!!; ?', { lang: 'en' });
    expect(r.correct).toBe(false);
    expect(r.normalizedExpected).toBe('');
    expect(r.matchedCandidate).toBe('!!');
    expect(r.diff).toEqual(computeCharDiff('', r.normalizedInput));
  });

  it('still picks the nearest of several real alternates', () => {
    const r = matchTypedAnswer('journy', 'trip; journey', { lang: 'en' });
    expect(r.matchedCandidate).toBe('journey');
  });
});
