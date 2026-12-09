import { compareCodeUnits } from '../compare.ts';
import { getEnabledLayoutsForDeck, type CollectionState } from '../events/replay.ts';
import type { NoteUpsertedPayload } from '../events/types.ts';
import { deriveNoteId } from '../ids.ts';
import { normalizeLanguage } from '../languages/normalize.ts';
import { noteField } from '../model/note-fields.ts';
import { isFieldFilled } from '../model/optional-cards.ts';
import type { Deck } from '../model/types.ts';
import { normalizeTagList } from '../tags/index.ts';
import { duplicateKeyField, normalizeDuplicateKey } from '../tags/duplicates.ts';

/**
 * A note typed in by hand ("Add card" on a deck row or in Library). It becomes one ordinary
 * `NoteUpserted` event, like a Dictionary add or a CSV row, and replay derives its cards, so it
 * is a new card in Study at once. Everything here is pure; the UI appends the event.
 */

/** The per-note text-to-speech override the editor offers beside the note type's own fields. */
const SPEECH_OVERRIDE_KEY = 'speech_override';

/**
 * The fields a new note must fill at least one of: every field an enabled layout of the deck
 * shows on the front, in the note type's field order. With no enabled layout (or no note type
 * field on any front) the note type's key field stands in, so a note can never be all blank.
 */
export function newNoteRequiredFields(state: CollectionState, deck: Deck): string[] {
  const noteType = state.noteTypes.get(deck.note_type_id);
  if (!noteType) return [];
  const fronts = new Set<string>();
  for (const layout of getEnabledLayoutsForDeck(state, deck)) {
    for (const key of layout.front_fields) fronts.add(key);
  }
  const required = noteType.fields.filter((f) => fronts.has(f.key)).map((f) => f.key);
  if (required.length > 0) return required;
  const key = duplicateKeyField(noteType);
  return key === undefined ? [] : [key];
}

/** True when every one of `required` is empty (whitespace counts as empty). */
export function isNewNoteBlank(
  required: readonly string[],
  fields: Readonly<Record<string, string>>,
): boolean {
  return required.every((key) => !isFieldFilled(noteField({ fields }, key)));
}

/**
 * Finds a live note of one deck whose key field is the same text as a draft's, compared the way
 * the duplicate finder compares (`normalizeDuplicateKey`: NFC, width variants, ruby, rich text,
 * spacing). Built once per deck and collection version, then asked on each keystroke.
 */
export interface DeckDuplicateIndex {
  /** The field compared: the note type's `sortKey` field, else its first; none for an unknown deck. */
  keyField: string | undefined;
  /** The matching note's id (the smallest, when several match), or `undefined`. */
  find(fields: Readonly<Record<string, string>>): string | undefined;
}

export function createDeckDuplicateIndex(
  state: CollectionState,
  deckId: string,
): DeckDuplicateIndex {
  const deck = state.decks.get(deckId);
  const keyField = duplicateKeyField(deck ? state.noteTypes.get(deck.note_type_id) : undefined);
  if (!deck || keyField === undefined) return { keyField: undefined, find: () => undefined };
  const language = normalizeLanguage(deck.language);
  let byKey: Map<string, string> | undefined;
  const build = () => {
    const map = new Map<string, string>();
    for (const noteId of state.noteIdsByDeck.get(deckId) ?? []) {
      const note = state.notes.get(noteId);
      if (!note || note.archived || note.deck_id !== deckId) continue;
      const key = normalizeDuplicateKey(noteField(note, keyField) ?? '', language);
      if (key === '') continue;
      const seen = map.get(key);
      if (seen === undefined || compareCodeUnits(note.id, seen) < 0) map.set(key, note.id);
    }
    return map;
  };
  return {
    keyField,
    find(fields) {
      const key = normalizeDuplicateKey(noteField({ fields }, keyField) ?? '', language);
      if (key === '') return undefined;
      byKey ??= build();
      return byKey.get(key);
    },
  };
}

export interface NewNoteInput {
  deckId: string;
  /** Draft values by field key; empty and whitespace-only values are left out. */
  fields: Readonly<Record<string, string>>;
  tags: readonly string[];
  /** A fresh unique key (the UI passes a UUIDv7, as CSV import does for a row without an id). */
  sourceKey: string;
  /** Event time; also the note's `created_order`, so it is studied after the deck's other new cards. */
  nowMs: number;
}

export type NewNotePlan =
  | {
      ok: true;
      payload: NoteUpsertedPayload;
      /** A live note of the same deck with the same key field: worth a warning, never a block. */
      duplicateNoteId: string | undefined;
    }
  | { ok: false; error: 'unknown_deck' }
  | { ok: false; error: 'blank'; requiredFields: string[] };

/**
 * Checks a typed-in note and builds its `NoteUpserted` payload: only the deck's note type fields
 * (plus the speech override) that hold text, trimmed; the tags normalized; provenance `user`. Refused when
 * the deck is unknown or archived, or when every required field is empty.
 */
export function planNewNote(state: CollectionState, input: NewNoteInput): NewNotePlan {
  const deck = state.decks.get(input.deckId);
  if (!deck || deck.archived) return { ok: false, error: 'unknown_deck' };
  const noteType = state.noteTypes.get(deck.note_type_id);
  const allowed = noteType ? new Set(noteType.fields.map((f) => f.key)) : undefined;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.fields)) {
    if (allowed && !allowed.has(key) && key !== SPEECH_OVERRIDE_KEY) continue;
    // Trimmed, so a stray space typed around a word never shows on the card or hides a match.
    if (isFieldFilled(value)) fields[key] = value.trim();
  }
  const requiredFields = newNoteRequiredFields(state, deck);
  if (isNewNoteBlank(requiredFields, fields)) return { ok: false, error: 'blank', requiredFields };
  return {
    ok: true,
    payload: {
      note_id: deriveNoteId(deck.id, input.sourceKey),
      deck_id: deck.id,
      source_key: input.sourceKey,
      fields,
      tags: normalizeTagList(input.tags),
      provenance: { source: 'user', reviewed: true },
      created_order: input.nowMs,
    },
    duplicateNoteId: createDeckDuplicateIndex(state, deck.id).find(fields),
  };
}
