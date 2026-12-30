import type { CollectionState } from '../events/replay.ts';
import { normalizeAddedTag } from '../events/tag-adds.ts';
import type { NoteTagsAddedPayload } from '../events/types.ts';
import { normalizeLanguage } from '../languages/normalize.ts';
import { noteField } from '../model/note-fields.ts';
import type { Note, NoteType } from '../model/types.ts';
import { stripRichText } from '../parsers/rich-text.ts';
import { parseRuby } from '../parsers/ruby.ts';
import { compareCodeUnits } from '../compare.ts';

/**
 * Duplicate finder (Browse): notes in different decks whose key field is the same text, mainly
 * imported lists (HSK, JLPT) that overlap the user's own decks. Import already skips duplicates
 * inside one deck (`source_key`); this looks across the whole collection, read-only. Acting on a
 * group (open, tag, archive) goes through the ordinary Browse events (`tags/bulk.ts`).
 */

export interface DuplicateGroup {
  /** The normalized key text the notes share. */
  key: string;
  /** Normalized deck language the group belongs to (`ja`, `zh-Hans`, `ko`, ...). */
  language: string;
  /** Shared normalized Hanja when a Korean group is narrowed to one Hanja form. */
  hanja?: string;
  /** Note ids, sorted by deck name, then note id. */
  noteIds: string[];
  /** Distinct deck ids in the group, sorted by id. */
  deckIds: string[];
}

export interface FindDuplicateOptions {
  /**
   * Only groups whose notes sit in two or more decks (default `true`). With `false`, two notes of
   * one deck with the same key also form a group.
   */
  acrossDecksOnly?: boolean;
  /** Include archived notes (default `false`). Notes of archived decks are always left out. */
  includeArchived?: boolean;
  /**
   * In Korean decks, treat notes whose Hanja differ (e.g. `家庭` vs `柯亭`) as distinct homonyms
   * rather than duplicates (default `true`). Notes without Hanja still match.
   */
  distinguishHanja?: boolean;
}

const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/u;
const HAN_CHARS = /\p{Script=Han}/gu;

/** Drops parenthetical segments (`(...)` / `（...）`) in linear time without regex backtracking. */
function stripParentheticals(value: string): string {
  let out = '';
  let depth = 0;
  for (const ch of value) {
    if (ch === '(' || ch === '（') {
      depth += 1;
    } else if ((ch === ')' || ch === '）') && depth > 0) {
      depth -= 1;
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

/**
 * Width and jamo variants folded to their standard forms: the Halfwidth and Fullwidth Forms
 * block (full-width Latin and digits, half-width katakana and Hangul) and Hangul Compatibility
 * Jamo. Only these runs get NFKC; the rest of the text keeps NFC, because full NFKC would also
 * rewrite circled numbers, unit squares and similar symbols. CJK compatibility ideographs
 * (U+F900 block) are canonical singletons, so plain NFC already maps them to the unified form.
 */
const WIDTH_AND_JAMO_VARIANTS = /[\u3131-\u318e\uff01-\uffef]+/gu;

/**
 * Normalizes a key field for comparison: Unicode NFC, width and compatibility-jamo variants
 * folded, ruby markup (`漢字[かな]`, `{base|reading}`) reduced to one side, whitespace trimmed and
 * inner runs collapsed to one space. Case is kept, so `Polish` and `polish` stay apart.
 *
 * Ruby keeps its base (`学校[がっこう]` -> `学校`), except in Korean decks, where the Hangul side
 * wins (`學校[학교]` -> `학교`), so a Hanja-annotated note matches a plain Hangul one.
 *
 * The field editor's rich-text markup is stripped first (`{b:학교}` -> `학교`), cloze answers
 * included, so bold / colour spans don't hide a match.
 */
export function normalizeDuplicateKey(value: string, language?: string): string {
  const folded = stripRichText(value)
    .normalize('NFC')
    .replace(WIDTH_AND_JAMO_VARIANTS, (run) => run.normalize('NFKC'))
    .normalize('NFC');
  const korean = language !== undefined && normalizeLanguage(language) === 'ko';
  const plain = parseRuby(folded)
    .map((seg) => {
      if (seg.type === 'text') return seg.value;
      if (korean && HANGUL.test(seg.reading) && !HANGUL.test(seg.base)) return seg.reading;
      return seg.base;
    })
    .join('');
  return plain.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** The note type's key field: the field marked `sortKey`, else the first field. */
export function duplicateKeyField(noteType: NoteType | undefined): string | undefined {
  if (!noteType) return undefined;
  return (noteType.fields.find((f) => f.sortKey) ?? noteType.fields[0])?.key;
}

/** The note type's dedicated Hanja field, if it has one. */
export function duplicateHanjaField(noteType: NoteType | undefined): string | undefined {
  return noteType?.fields.find((f) => f.key === 'hanja')?.key;
}

/**
 * Extracts a normalized Hanja signature for homonym comparison: strips rich text, applies NFC
 * (canonicalizing CJK Compatibility Ideographs), drops parenthetical variant forms like `床上 (牀上)`
 * when primary Hanja appear outside parentheses, and keeps only Han ideographs. Pure Hangul
 * readings or empty fields return `''`.
 */
export function normalizeDuplicateHanja(value: string): string {
  const nfc = stripRichText(value).normalize('NFC');
  const primary = stripParentheticals(nfc).match(HAN_CHARS)?.join('') ?? '';
  if (primary !== '') return primary;
  return nfc.match(HAN_CHARS)?.join('') ?? '';
}

function noteHanjaKey(note: Note, keyField: string, hanjaField: string | undefined): string {
  if (hanjaField !== undefined) {
    const fromHanja = normalizeDuplicateHanja(noteField(note, hanjaField) ?? '');
    if (fromHanja !== '') return fromHanja;
  }
  return normalizeDuplicateHanja(noteField(note, keyField) ?? '');
}

/** The Han characters of a note: of its Hanja field, else of its key field. `''` for none. */
export function noteHanja(note: Note, noteType: NoteType | undefined): string {
  const keyField = duplicateKeyField(noteType);
  if (keyField === undefined) return '';
  return noteHanjaKey(note, keyField, duplicateHanjaField(noteType));
}

/** A note's key field as the finder compares it (`normalizeDuplicateKey`). */
export function noteKeyText(note: Note, noteType: NoteType | undefined, language?: string): string {
  const keyField = duplicateKeyField(noteType);
  if (keyField === undefined) return '';
  return normalizeDuplicateKey(noteField(note, keyField) ?? '', language);
}

interface CandidateSlice {
  hanja?: string;
  notes: Note[];
}

function splitByHanja(notes: readonly Note[], hanjaOf: (note: Note) => string): CandidateSlice[] {
  const byHanja = new Map<string, Note[]>();
  const blank: Note[] = [];
  for (const note of notes) {
    const h = hanjaOf(note);
    if (h === '') {
      blank.push(note);
    } else {
      const list = byHanja.get(h);
      if (list) list.push(note);
      else byHanja.set(h, [note]);
    }
  }
  if (byHanja.size === 0) return [{ notes: [...notes] }];
  if (byHanja.size === 1) {
    const [singleHanja] = byHanja.keys();
    return [{ ...(blank.length === 0 ? { hanja: singleHanja } : {}), notes: [...notes] }];
  }
  // When every note carries explicit Hanja and multiple Hanja exist, split into homonym slices so
  // distinct words never collide. If any note lacks Hanja, keep the bucket together so a real
  // duplicate with a blank Hanja field is never hidden.
  if (blank.length > 0) return [{ notes: [...notes] }];
  return [...byHanja.entries()]
    .sort((a, b) => compareCodeUnits(a[0], b[0]))
    .map(([hanja, slice]) => ({ hanja, notes: slice }));
}

/**
 * Groups notes with the same normalized key field and deck language. Deterministic: groups are
 * sorted by language, then key, then Hanja; notes by deck name, then note id.
 */
export function findDuplicateGroups(
  state: CollectionState,
  options: FindDuplicateOptions = {},
): DuplicateGroup[] {
  const acrossDecksOnly = options.acrossDecksOnly ?? true;
  const distinguishHanja = options.distinguishHanja ?? true;
  const keyFieldByNoteType = new Map<string, string | undefined>();
  const hanjaFieldByNoteType = new Map<string, string | undefined>();
  const buckets = new Map<string, { key: string; language: string; notes: Note[] }>();

  for (const note of state.notes.values()) {
    if (note.archived && options.includeArchived !== true) continue;
    const deck = state.decks.get(note.deck_id);
    if (!deck || deck.archived) continue;
    let field = keyFieldByNoteType.get(deck.note_type_id);
    if (!keyFieldByNoteType.has(deck.note_type_id)) {
      const nt = state.noteTypes.get(deck.note_type_id);
      field = duplicateKeyField(nt);
      keyFieldByNoteType.set(deck.note_type_id, field);
      hanjaFieldByNoteType.set(deck.note_type_id, duplicateHanjaField(nt));
    }
    if (field === undefined) continue;
    const language = normalizeLanguage(deck.language);
    const key = normalizeDuplicateKey(noteField(note, field) ?? '', language);
    if (key === '') continue;
    const bucketKey = `${language}\u0000${key}`;
    const bucket = buckets.get(bucketKey);
    if (bucket) bucket.notes.push(note);
    else buckets.set(bucketKey, { key, language, notes: [note] });
  }

  const deckName = (id: string) => state.decks.get(id)?.name ?? '';
  const hanjaOf = (note: Note): string => {
    const deck = state.decks.get(note.deck_id);
    if (!deck) return '';
    const keyField = keyFieldByNoteType.get(deck.note_type_id);
    if (keyField === undefined) return '';
    return noteHanjaKey(note, keyField, hanjaFieldByNoteType.get(deck.note_type_id));
  };

  const groups: DuplicateGroup[] = [];
  for (const { key, language, notes } of buckets.values()) {
    if (notes.length < 2) continue;
    const slices: CandidateSlice[] =
      distinguishHanja && language === 'ko' ? splitByHanja(notes, hanjaOf) : [{ notes }];
    for (const slice of slices) {
      if (slice.notes.length < 2) continue;
      const deckIds = [...new Set(slice.notes.map((n) => n.deck_id))].sort(compareCodeUnits);
      if (acrossDecksOnly && deckIds.length < 2) continue;
      const noteIds = [...slice.notes]
        .sort(
          (a, b) =>
            compareCodeUnits(deckName(a.deck_id), deckName(b.deck_id)) ||
            compareCodeUnits(a.id, b.id),
        )
        .map((n) => n.id);
      groups.push({
        key,
        language,
        ...(slice.hanja !== undefined ? { hanja: slice.hanja } : {}),
        noteIds,
        deckIds,
      });
    }
  }
  return groups.sort(
    (a, b) =>
      compareCodeUnits(a.language, b.language) ||
      compareCodeUnits(a.key, b.key) ||
      compareCodeUnits(a.hanja ?? '', b.hanja ?? ''),
  );
}

/**
 * The note of a group to keep: the oldest one. Notes carry no creation time, so "oldest" is the
 * note of the earliest-created deck (`Deck.created_at`; unknown counts as newest), then the lowest `created_order` (its row
 * in that deck), then the lowest note id. `undefined` when no note of the group is known.
 */
export function oldestDuplicateNoteId(
  state: CollectionState,
  noteIds: readonly string[],
): string | undefined {
  let best: Note | undefined;
  let bestDeckAt = 0;
  for (const id of noteIds) {
    const note = state.notes.get(id);
    if (!note) continue;
    const createdAt = state.decks.get(note.deck_id)?.created_at ?? 0;
    // 0 means the deck's creation time is unknown: such a deck counts as the newest.
    const deckAt = createdAt > 0 ? createdAt : Number.MAX_SAFE_INTEGER;
    if (
      !best ||
      deckAt < bestDeckAt ||
      (deckAt === bestDeckAt &&
        (note.created_order < best.created_order ||
          (note.created_order === best.created_order && compareCodeUnits(note.id, best.id) < 0)))
    ) {
      best = note;
      bestDeckAt = deckAt;
    }
  }
  return best?.id;
}

/**
 * The extra copies across `groups`: every known note but the oldest of its group
 * ({@link oldestDuplicateNoteId}), in group order.
 */
export function extraDuplicateCopies(
  state: CollectionState,
  groups: readonly Pick<DuplicateGroup, 'noteIds'>[],
): string[] {
  const out: string[] = [];
  for (const group of groups) {
    const keep = oldestDuplicateNoteId(state, group.noteIds);
    for (const id of group.noteIds) {
      if (id !== keep && state.notes.has(id)) out.push(id);
    }
  }
  return out;
}

/** The tag the duplicate finder adds, so the notes can be found again with `#duplicate`. */
export const DUPLICATE_TAG = 'duplicate';

/**
 * Set-union `NoteTagsAdded` payloads tagging exactly `noteIds` with {@link DUPLICATE_TAG}
 * (sorted by note id, skipping unknown notes and notes that already carry it). Unlike a
 * `NoteUpserted` tag rewrite, an add never overwrites a concurrent tag edit on another device.
 */
export function planDuplicateTagAdds(
  state: CollectionState,
  noteIds: Iterable<string>,
): NoteTagsAddedPayload[] {
  const tag = normalizeAddedTag(DUPLICATE_TAG);
  const out: NoteTagsAddedPayload[] = [];
  for (const id of [...new Set(noteIds)].sort(compareCodeUnits)) {
    const note = state.notes.get(id);
    if (!note || note.tags.some((t) => normalizeAddedTag(t) === tag)) continue;
    out.push({ note_id: id, tags: [tag] });
  }
  return out;
}
