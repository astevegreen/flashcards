/**
 * Typed-answer matching & character-level diff engine per blueprint §5.2.
 * Exported strictly via lazy subpath `@flash/core/answer-match` so `wanakana` adds 0 KB
 * to the initial study-screen JS bundle (§8).
 */

import { toHiragana, toKana } from 'wanakana';
import { stripCloze } from '../parsers/cloze.ts';
import { formatPinyin } from '../parsers/pinyin.ts';
import type { RubyDisplay } from '../model/types.ts';
import { stripRichText } from '../parsers/rich-text.ts';
import { stripRuby } from '../parsers/ruby.ts';

export interface AnswerMatchOptions {
  lang: string;
  /** Japanese: treat hiragana and katakana as equivalent (default true). */
  jaKanaEquivalent?: boolean;
  /** Mandarin: ignore pinyin tone marks/numbers (default false). */
  zhIgnoreTones?: boolean;
  /** The layout's ruby flag; it picks which reduction of a ruby answer counts (see {@link expandAnswerCandidates}). */
  rubyDisplay?: RubyDisplay;
}

export type DiffOpType = 'equal' | 'insert' | 'delete';

export interface DiffOp {
  op: DiffOpType;
  text: string;
}

/** A note on a correct verdict the UI can show: `spacing` = accepted, but the spaces differ (ko/ja/zh). */
export type AnswerMatchNote = 'spacing';

export interface AnswerMatchResult {
  correct: boolean;
  /** 3 = Good, 1 = Again (always overridable by user). */
  suggestedRating: 3 | 1;
  normalizedInput: string;
  normalizedExpected: string;
  matchedCandidate: string;
  candidates: string[];
  diff: DiffOp[];
  /** Set only on a correct verdict that needed a lenient step the learner should see. */
  note?: AnswerMatchNote;
}

const MAX_OPTIONAL_COMBINATIONS = 16;
const MAX_TOTAL_CANDIDATES = 64;

/**
 * Splits alternate answers on `;` or `|` outside parentheses `(...)` / `（...）`.
 */
function splitAlternates(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(' || ch === '（') {
      parenDepth += 1;
      current += ch;
    } else if ((ch === ')' || ch === '）') && parenDepth > 0) {
      parenDepth -= 1;
      current += ch;
    } else if (parenDepth === 0 && (ch === ';' || ch === '|')) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

const DIGIT = /\d/;

/**
 * Splits one alternate into its list parts on `,`, `/` or `、` outside parentheses; a `,` or `/`
 * between two digits (`1,000`, `1/2`) is not a separator. Returns `[]` unless there are 2+ parts.
 */
function isListSeparatorAt(chunk: string, i: number): boolean {
  const ch = chunk[i];
  if (ch === '、') return true;
  if (ch !== ',' && ch !== '/') return false;
  return !(DIGIT.test(chunk[i - 1] ?? '') && DIGIT.test(chunk[i + 1] ?? ''));
}

function splitListParts(chunk: string): string[] {
  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i] ?? '';
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    }
    if (parenDepth === 0 && isListSeparatorAt(chunk, i)) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts.length >= 2 ? parts : [];
}

/**
 * Whether `text` reads as a sentence (`.?!。？！` outside parentheses, ignoring an ellipsis and a
 * trailing `etc.`); a sentence's commas are not list separators.
 */
function hasSentencePunctuation(text: string): boolean {
  const outsideParens = text
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\.{2,}|…/g, ' ')
    .replace(/\betc\./gi, ' ');
  return /[.?!。？！]/.test(outsideParens);
}

/**
 * Expands optional `(…)` / `（…）` segments into up to `MAX_OPTIONAL_COMBINATIONS` variants.
 */
function expandOptionalSegments(raw: string): string[] {
  const groups: Array<{ start: number; end: number; inner: string }> = [];
  let depth = 0;
  let start = -1;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(' || ch === '（') {
      if (depth === 0) start = i;
      depth += 1;
    } else if ((ch === ')' || ch === '）') && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        groups.push({ start, end: i + 1, inner: raw.slice(start + 1, i) });
        start = -1;
      }
    }
  }

  if (groups.length === 0) {
    return [raw.trim()].filter((s) => s.length > 0);
  }

  // Cap expanded groups to 4 (2^4 = 16 combinations) to avoid exponential blowup
  const expandable = groups.slice(0, 4);
  const results: string[] = [];
  const seen = new Set<string>();

  const totalMasks = Math.min(1 << expandable.length, MAX_OPTIONAL_COMBINATIONS);
  for (let mask = 0; mask < totalMasks; mask++) {
    let built = '';
    let cursor = 0;
    for (let gIdx = 0; gIdx < expandable.length; gIdx++) {
      const g = expandable[gIdx];
      if (!g) continue;
      built += raw.slice(cursor, g.start);
      if ((mask & (1 << gIdx)) !== 0) {
        built += g.inner;
      }
      cursor = g.end;
    }
    built += raw.slice(cursor);
    const cleaned = built.replace(/\s+/g, ' ').trim();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      results.push(cleaned);
    }
  }

  return results;
}

function isJapaneseLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'ja' || l.startsWith('ja-');
}

function isChineseLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'zh' || l.startsWith('zh-');
}

function isKoreanLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'ko' || l.startsWith('ko-');
}

const MACRON_ROMAJI: Readonly<Record<string, string>> = {
  ā: 'aa',
  ī: 'ii',
  ū: 'uu',
  ē: 'ee',
  ō: 'ou',
  Ā: 'AA',
  Ī: 'II',
  Ū: 'UU',
  Ē: 'EE',
  Ō: 'OU',
};

/** Kana or kanji: a ja candidate without any is English (or romaji) text and skips the kana path. */
const JAPANESE_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]/u;
/** Hangul, Han or kana: only such candidates may match with the spaces removed. */
const CJK_SCRIPT = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** The vowel of each hiragana (katakana is mapped onto it); `ん`, `っ` and symbols have none. */
const KANA_VOWEL_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['a', 'あぁかがさざただなはばぱまやゃらわゎ'],
  ['i', 'いぃきぎしじちぢにひびぴみりゐ'],
  ['u', 'うぅくぐすずつづぬふぶぷむゆゅるゔ'],
  ['e', 'えぇけげせぜてでねへべぺめれゑ'],
  ['o', 'おぉこごそぞとどのほぼぽもよょろを'],
];
const KANA_VOWEL = new Map<string, string>();
for (const [vowel, row] of KANA_VOWEL_ROWS) {
  for (const ch of row) {
    KANA_VOWEL.set(ch, vowel);
    // The katakana twin sits 0x60 above the hiragana
    KANA_VOWEL.set(String.fromCodePoint((ch.codePointAt(0) ?? 0) + 0x60), vowel);
  }
}
const FULL_VOWEL_KANA = new Map<string, string>([
  ['あ', 'a'],
  ['い', 'i'],
  ['う', 'u'],
  ['え', 'e'],
  ['お', 'o'],
  ['ア', 'a'],
  ['イ', 'i'],
  ['ウ', 'u'],
  ['エ', 'e'],
  ['オ', 'o'],
]);

/** Whether the vowel kana `vowel` lengthens a preceding kana ending in `previous`. */
function lengthensVowel(previous: string, vowel: string): boolean {
  return (
    vowel === previous || (previous === 'o' && vowel === 'u') || (previous === 'e' && vowel === 'i')
  );
}

/**
 * Folds Japanese long vowels to `ー`: a vowel kana that repeats the vowel before it, `う` after an
 * o-row kana and `い` after an e-row kana, so `こーひー`, `こおひい` and `こうひい` (and `ノート`,
 * `のうと`) compare equal. Used on both sides for matching only, never for display.
 */
function foldJaLongVowels(text: string): string {
  let out = '';
  let previous = '';
  for (const ch of text) {
    const vowel = FULL_VOWEL_KANA.get(ch);
    if (vowel && previous && lengthensVowel(previous, vowel)) {
      out += 'ー';
      continue;
    }
    out += ch;
    if (ch !== 'ー') previous = KANA_VOWEL.get(ch) ?? '';
  }
  return out;
}

/**
 * Leading English words dropped on both sides: "to eat" = "eat", "the book" = "book". Each set
 * leaves out the words that are also syllables of the field's language: ko keeps "an"; zh keeps
 * "a" and "an" (阿 ā, 安 ān), so "a yi" (阿姨) never loses its first syllable.
 */
const LEADING_FUNCTION_WORD_EN = /^(?:to|a|an|the) (?=\S)/;
const LEADING_FUNCTION_WORD_KO = /^(?:to|a|the) (?=\S)/;
const LEADING_FUNCTION_WORD_ZH = /^(?:to|the) (?=\S)/;

function stripPinyinTones(text: string): string {
  // Decompose NFD so tone combining marks (macron, acute, caron, grave) separate cleanly
  // while preserving diaeresis (\u0308) on `ü`.
  return text
    .normalize('NFD')
    .replace(/[\u0304\u0301\u030c\u0300]/g, '')
    .normalize('NFC');
}

/**
 * Normalizes a string according to universal and language-specific rules (§5.2).
 */
export function normalizeForMatching(raw: string, options: AnswerMatchOptions): string {
  let text = raw.normalize('NFKC').trim();
  if (!text) return '';

  const { lang, jaKanaEquivalent = true, zhIgnoreTones = false } = options;

  if (isChineseLang(lang)) {
    // Convert numbered pinyin (`ni3`, `lv4`, `nu:3`) BEFORE stripping punctuation so `u:` is handled
    text = formatPinyin(text);
    text = text.toLowerCase();
    if (zhIgnoreTones) {
      text = stripPinyinTones(text);
    }
  } else if (isJapaneseLang(lang)) {
    // Macron romaji (`gakkō`, `kōhī`) spells a long vowel: `ō` -> `ou`, the others doubled
    text = text.replace(/[āīūēōĀĪŪĒŌ]/g, (ch) => MACRON_ROMAJI[ch] ?? ch);
    if (jaKanaEquivalent) {
      // Preserve `ー` (U+30FC) so katakana loanwords (`ラーメン`/`コーヒー`) match both `らーめん`/`こーひー` and `ra-men`/`ko-hi-`
      text = toHiragana(text, { passRomaji: false, convertLongVowelMark: false });
    } else {
      text = toKana(text);
    }
    text = text.toLowerCase();
  } else {
    text = text.toLowerCase();
  }

  // Strip apostrophes without inserting spaces (`don't` === `dont`, `xī'ān` === `xīān`)
  text = text.replace(/['’ʼ]/g, '');
  // Strip Unicode punctuation and symbols while preserving letters, numbers, combining marks, and `ー` (U+30FC, \p{Lm})
  text = text.replace(/[\p{P}\p{S}]+/gu, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  if (isKoreanLang(lang) || isChineseLang(lang)) {
    text = text.normalize('NFC');
  }

  return text;
}

/**
 * Live romaji -> kana converter for Japanese typed-answer input (`IMEMode: true` keeps trailing `n` pending).
 */
export function convertJaRomajiLive(value: string): string {
  if (!value) return value;
  return toKana(value, { IMEMode: true });
}

/**
 * Computes a Unicode code-point LCS character diff transforming `expected` -> `actual`.
 * - `equal`: character present in both
 * - `delete`: character missing from user's input (present in expected)
 * - `insert`: extra/wrong character typed by user (present in actual)
 */
export function computeCharDiff(expected: string, actual: string): DiffOp[] {
  const a = Array.from(expected);
  const b = Array.from(actual);
  const n = a.length;
  const m = b.length;

  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ op: 'insert', text: actual }];
  if (m === 0) return [{ op: 'delete', text: expected }];

  // Guard against extreme lengths (> 400 code points) to stay O(1) ms on main thread
  if (n * m > 160_000) {
    return expected === actual
      ? [{ op: 'equal', text: expected }]
      : [
          { op: 'delete', text: expected },
          { op: 'insert', text: actual },
        ];
  }

  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = down >= right ? down : right;
      }
    }
  }

  const ops: DiffOp[] = [];
  const pushOp = (op: DiffOpType, ch: string): void => {
    const last = ops[ops.length - 1];
    if (last && last.op === op) {
      last.text += ch;
    } else {
      ops.push({ op, text: ch });
    }
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const ai = a[i] ?? '';
    const bj = b[j] ?? '';
    if (ai === bj) {
      pushOp('equal', ai);
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      pushOp('delete', ai);
      i += 1;
    } else {
      pushOp('insert', bj);
      j += 1;
    }
  }
  while (i < n) {
    pushOp('delete', a[i] ?? '');
    i += 1;
  }
  while (j < m) {
    pushOp('insert', b[j] ?? '');
    j += 1;
  }

  return ops;
}

function diffEditCost(ops: readonly DiffOp[]): number {
  let cost = 0;
  for (const op of ops) {
    if (op.op !== 'equal') {
      cost += Array.from(op.text).length;
    }
  }
  return cost;
}

/**
 * The ruby reductions a typed answer may match, following what the card shows for the field:
 * - `both` (or no flag): the ruby itself is shown, so the bases and the readings both count
 *   (bases first, as before the flag);
 * - `readings`: the readings, plus the bases (writing the full form is never wrong);
 * - `bases`: only the bases (the readings are not shown).
 */
function rubyReductions(rubyDisplay: RubyDisplay | undefined): RubyDisplay[] {
  if (rubyDisplay === 'bases') return ['bases'];
  if (rubyDisplay === 'readings') return ['readings', 'bases'];
  return ['bases', 'readings'];
}

/**
 * Expands `expectedRaw` (stripping bold/italic/colour markup and cloze, reducing ruby per {@link rubyReductions}, NFKC,
 * splitting `;`/`|`, expanding `(...)`) into displayable candidates. Unless the text reads as a sentence, each
 * alternate's `,` / `/` / `、` list parts follow as extra candidates (the whole alternate still counts).
 */
export function expandAnswerCandidates(expectedRaw: string, rubyDisplay?: RubyDisplay): string[] {
  const plain = stripCloze(stripRichText(expectedRaw));
  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const reduction of rubyReductions(rubyDisplay)) {
    // NFKC first, so fullwidth `；` `｜` `，` `／` `（…）` separate like their ASCII forms
    const cleaned = stripRuby(plain, reduction).normalize('NFKC').trim();
    if (!cleaned) continue;
    const alternates = splitAlternates(cleaned);
    const listParts = hasSentencePunctuation(cleaned) ? [] : alternates.flatMap(splitListParts);
    for (const expanded of [...alternates, ...listParts].flatMap(expandOptionalSegments)) {
      if (seen.has(expanded)) continue;
      seen.add(expanded);
      candidates.push(expanded);
      if (candidates.length >= MAX_TOTAL_CANDIDATES) return candidates;
    }
  }

  return candidates;
}

const PINYIN_LETTERS = /^[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ\s]+$/i;

function isEnglishLang(lang: string): boolean {
  const l = lang.toLowerCase();
  return l === 'en' || l.startsWith('en-');
}

/** A ja candidate with no kana or kanji is English (or romaji) and is matched as `en`, never turned into kana. */
function optionsForCandidate(cand: string, options: AnswerMatchOptions): AnswerMatchOptions {
  if (isJapaneseLang(options.lang) && !JAPANESE_SCRIPT.test(cand))
    return { ...options, lang: 'en' };
  return options;
}

/** A romanized Mandarin field (`zh-Latn-pinyin`): its text is pinyin, never English. */
function isPinyinLang(lang: string): boolean {
  const subtags = lang.toLowerCase().split('-');
  return subtags[0] === 'zh' && subtags.includes('latn');
}

/**
 * The lenient comparison key of a normalized string: long vowels folded (ja); a leading English
 * function word dropped for en, ko and zh (see {@link LEADING_FUNCTION_WORD_EN}), never in a
 * pinyin field.
 */
function matchKey(normalized: string, lang: string): string {
  if (isJapaneseLang(lang)) return foldJaLongVowels(normalized);
  if (isKoreanLang(lang)) return normalized.replace(LEADING_FUNCTION_WORD_KO, '');
  if (isPinyinLang(lang)) return normalized;
  if (isChineseLang(lang)) return normalized.replace(LEADING_FUNCTION_WORD_ZH, '');
  if (isEnglishLang(lang)) return normalized.replace(LEADING_FUNCTION_WORD_EN, '');
  return normalized;
}

/** How spaces may differ: `silent` for pinyin letters (zh), `noted` for Hangul/Han/kana (ko, ja, zh). */
function spacingLeniency(normCand: string, lang: string): 'none' | 'silent' | 'noted' {
  if (isChineseLang(lang) && PINYIN_LETTERS.test(normCand)) return 'silent';
  const cjkLang = isKoreanLang(lang) || isJapaneseLang(lang) || isChineseLang(lang);
  return cjkLang && CJK_SCRIPT.test(normCand) ? 'noted' : 'none';
}

const compact = (text: string): string => text.replace(/\s+/g, '');

interface PreparedSide {
  normalized: string;
  key: string;
}

interface PreparedCandidate {
  cand: string;
  lang: string;
  expected: PreparedSide;
  input: PreparedSide;
}

function prepareCandidates(
  input: string,
  candidates: readonly string[],
  options: AnswerMatchOptions,
): PreparedCandidate[] {
  const inputByLang = new Map<string, PreparedSide>();
  const prepared: PreparedCandidate[] = [];
  for (const cand of candidates) {
    const candOptions = optionsForCandidate(cand, options);
    const { lang } = candOptions;
    const normalized = normalizeForMatching(cand, candOptions);
    let inputSide = inputByLang.get(lang);
    if (!inputSide) {
      const normalizedIn = normalizeForMatching(input, candOptions);
      inputSide = { normalized: normalizedIn, key: matchKey(normalizedIn, lang) };
      inputByLang.set(lang, inputSide);
    }
    prepared.push({
      cand,
      lang,
      expected: { normalized, key: matchKey(normalized, lang) },
      input: inputSide,
    });
  }
  return prepared;
}

/** First pass: equal after normalizing, or after the lenient key (articles, long vowels). */
function findExactMatch(prepared: readonly PreparedCandidate[]): PreparedCandidate | undefined {
  return prepared.find(
    (p) =>
      p.expected.normalized.length > 0 &&
      (p.input.normalized === p.expected.normalized || p.input.key === p.expected.key),
  );
}

/** Second pass: equal once spaces are removed, where {@link spacingLeniency} allows it. */
function findSpacingMatch(
  prepared: readonly PreparedCandidate[],
): { match: PreparedCandidate; noted: boolean } | undefined {
  for (const p of prepared) {
    if (p.expected.normalized.length === 0) continue;
    const leniency = spacingLeniency(p.expected.normalized, p.lang);
    if (leniency !== 'none' && compact(p.input.key) === compact(p.expected.key)) {
      return { match: p, noted: leniency === 'noted' };
    }
  }
  return undefined;
}

/**
 * Evaluates a user's typed answer against `expectedRaw` per blueprint §5.2.
 */
export function matchTypedAnswer(
  input: string,
  expectedRaw: string,
  options: AnswerMatchOptions,
): AnswerMatchResult {
  const candidates = expandAnswerCandidates(expectedRaw, options.rubyDisplay);

  if (candidates.length === 0) {
    const normalizedInput = normalizeForMatching(input, options);
    const fallbackExpected = normalizeForMatching(expectedRaw, options);
    const correct = normalizedInput === fallbackExpected && fallbackExpected.length > 0;
    return {
      correct,
      suggestedRating: correct ? 3 : 1,
      normalizedInput,
      normalizedExpected: fallbackExpected,
      matchedCandidate: expectedRaw.trim(),
      candidates: expectedRaw.trim() ? [expectedRaw.trim()] : [],
      diff: computeCharDiff(fallbackExpected, normalizedInput),
    };
  }

  const prepared = prepareCandidates(input, candidates, options);

  const exact = findExactMatch(prepared);
  if (exact) {
    return {
      correct: true,
      suggestedRating: 3,
      normalizedInput: exact.input.normalized,
      normalizedExpected: exact.expected.normalized,
      matchedCandidate: exact.cand,
      candidates,
      diff: [{ op: 'equal', text: exact.expected.normalized }],
    };
  }

  const spaced = findSpacingMatch(prepared);
  if (spaced) {
    const { match, noted } = spaced;
    return {
      correct: true,
      suggestedRating: 3,
      normalizedInput: match.input.normalized,
      normalizedExpected: match.expected.normalized,
      matchedCandidate: match.cand,
      candidates,
      // A noted match shows where the spaces differ; a pinyin one shows the answer as equal
      diff: noted
        ? computeCharDiff(match.expected.normalized, match.input.normalized)
        : [{ op: 'equal', text: match.expected.normalized }],
      ...(noted ? { note: 'spacing' as const } : {}),
    };
  }

  return closestMiss(prepared, candidates);
}

/** The wrong verdict, with the diff against the candidate that needs the fewest edits. */
function closestMiss(
  prepared: readonly PreparedCandidate[],
  candidates: string[],
): AnswerMatchResult {
  const first = prepared[0];
  let best: PreparedCandidate | undefined;
  let bestDiff: ReturnType<typeof computeCharDiff> = [];
  let bestCost = Number.POSITIVE_INFINITY;

  for (const p of prepared) {
    if (p.expected.normalized.length === 0) continue;
    const diff = computeCharDiff(p.expected.normalized, p.input.normalized);
    const cost = diffEditCost(diff);
    if (cost < bestCost) {
      bestCost = cost;
      best = p;
      bestDiff = diff;
    }
  }

  // Every candidate normalized to empty: keep the first one's result
  if (!best && first) {
    best = first;
    bestDiff = computeCharDiff(first.expected.normalized, first.input.normalized);
  }

  return {
    correct: false,
    suggestedRating: 1,
    normalizedInput: best?.input.normalized ?? '',
    normalizedExpected: best?.expected.normalized ?? '',
    matchedCandidate: best?.cand ?? '',
    candidates,
    diff: bestDiff,
  };
}
