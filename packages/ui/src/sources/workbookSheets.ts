import {
  FLASH_NAMESPACE_UUID,
  uuidv5,
  type CollectionState,
  type Deck,
  type SourceColumnMapping,
  type SourceKind,
} from '@flash/core';
import type { PlatformServices, SourceWarning } from '@flash/platform';
import { archiveHoldReason, type SourceRunContext } from './sourcesRegistry.ts';

/**
 * Excel workbooks, one deck per sheet (#252 for imports; owner, 8 Dec 2026 for linked files). Shared
 * by Excel imports and by linked `.xlsx` files in OneDrive, Dropbox, Google Drive and local
 * folders, which refresh each sheet into its own deck.
 */

/** One sheet of a workbook. */
export interface XlsxSheet {
  name: string;
  rows: string[][];
  /** Read by a reader that gives only the first sheet (the desktop shell's): the rest are lost. */
  firstSheetOnly?: true;
}

/** Said wherever a workbook was read by a reader that gives only its first sheet. */
export const FIRST_SHEET_ONLY_NOTICE =
  'Only the first sheet of a workbook is read on this device. Save each other sheet as CSV to bring it in.';

function sheetHasCells(rows: readonly (readonly string[])[]): boolean {
  return rows.some((row) => row.some((cell) => cell.trim() !== ''));
}

/** Thrown where this device has no Excel reader (the phone shells). */
export class ExcelUnreadableError extends Error {
  constructor(name: string, verb: 'import' | 'link') {
    super(
      `Excel files can't be read on this device. Save "${name}" as CSV in Excel and ${verb} that instead.`,
    );
    this.name = 'ExcelUnreadableError';
  }
}

export function excelUnreadableError(name: string, verb: 'import' | 'link'): Error {
  return new ExcelUnreadableError(name, verb);
}

/**
 * Reads a linked workbook's sheets. A device with no Excel reader (no folder adapter, or one that
 * says it can't parse) gets `unreadable`; a file that fails to parse says so and why.
 */
export async function readLinkedWorkbook(
  platform: PlatformServices,
  name: string,
  bytes: Uint8Array,
  unreadable: string,
): Promise<XlsxSheet[]> {
  try {
    await platform.getLocalFolderSources();
  } catch (err) {
    // The phone shells have no folder adapter, so no Excel reader.
    throw new Error(unreadable, { cause: err });
  }
  try {
    return await readXlsxSheets(platform, name, bytes, 'link');
  } catch (err) {
    if (err instanceof ExcelUnreadableError) throw new Error(unreadable, { cause: err });
    const why = err instanceof Error && err.message ? ` ${err.message}` : '';
    throw new Error(`"${name}" could not be read as an Excel file.${why}`, { cause: err });
  }
}

/**
 * The sheets of an `.xlsx` file that hold anything, in workbook order: each becomes its own deck.
 * A reader that gives only the first sheet gives one, named "Sheet1" and marked `firstSheetOnly`.
 */
export async function readXlsxSheets(
  platform: PlatformServices,
  name: string,
  bytes: Uint8Array,
  verb: 'import' | 'link' = 'import',
): Promise<XlsxSheet[]> {
  const adapter = await platform.getLocalFolderSources();
  if (adapter.canParseXlsx && !adapter.canParseXlsx()) throw excelUnreadableError(name, verb);
  if (!adapter.parseXlsxSheets) {
    return [{ name: 'Sheet1', rows: await adapter.parseXlsxBytes(bytes), firstSheetOnly: true }];
  }
  return (await adapter.parseXlsxSheets(bytes)).filter((s) => sheetHasCells(s.rows));
}

/**
 * A linked workbook's sheets that have column names in their first row, and a `sheet_no_headers`
 * warning for each one dropped. Linked cloud files and folder files both read workbooks this way.
 */
export function namedSheets(sheets: readonly XlsxSheet[]): {
  sheets: XlsxSheet[];
  warnings: SourceWarning[];
} {
  const named = sheets.filter((s) => (s.rows[0] ?? []).some((cell) => cell.trim() !== ''));
  const warnings = sheets
    .filter((s) => !named.includes(s))
    .map((s) => ({
      code: 'sheet_no_headers',
      message: `"${s.name}" has no column names in its first row.`,
    }));
  return { sheets: named, warnings };
}

/** `words.xlsx` + sheet "Verbs" -> "words – Verbs"; a one-sheet workbook keeps the file's name. */
export function workbookDeckName(base: string, sheet: string, sheetCount: number): string {
  return sheetCount > 1 ? `${base} – ${sheet}` : base;
}

/**
 * The deck of a linked workbook's sheet other than its main one: from the file's deck seed and the
 * sheet's name. Excel has no sheet id a reader gives, so a renamed sheet gets a new deck (the main
 * sheet excepted, see {@link planWorkbookSheets}).
 */
export function workbookSheetDeckId(seed: string, sheetName: string): string {
  return uuidv5(FLASH_NAMESPACE_UUID, `${seed}#sheet=${sheetName}`);
}

/** A deck the user deleted (`DeckDeleted`) that no later create has brought back. */
export function deletedDeck(state: CollectionState, deckId: string): Deck | undefined {
  return state.decks.has(deckId) ? undefined : state.deletedDecks.get(deckId);
}

export function deletedDeckRefreshMessage(deckName: string): string {
  return `The deck "${deckName}" was deleted. Link this source again to bring it back.`;
}

/** The decks in study or archived (not deleted) that carry one linked file. */
export function decksOfLinkedFile(
  state: CollectionState,
  kind: SourceKind,
  externalId: string,
): Deck[] {
  const decks: Deck[] = [];
  for (const deck of state.decks.values()) {
    if (deck.source?.kind === kind && deck.source.external_id === externalId) decks.push(deck);
  }
  return decks;
}

/**
 * Why a linked file is left alone on this refresh: its main deck is archived or deleted and no
 * other deck it fills is still in study. `null` to refresh it. A file whose main deck was deleted
 * is left alone until it is linked again (`relink`), which brings the deck back (owner, 8 Dec 2026).
 */
export function linkedFileSkip(
  state: CollectionState,
  mainDeckId: string,
  kind: SourceKind,
  externalId: string,
  relink = false,
): { reason: 'archived' | 'deleted'; deckName: string } | null {
  const live = state.decks.get(mainDeckId);
  const gone = live ? undefined : deletedDeck(state, mainDeckId);
  if (!live?.archived && !(gone && !relink)) return null;
  // Every sheet its own deck: the file still refreshes while one of its decks is in study.
  if (decksOfLinkedFile(state, kind, externalId).some((d) => !d.archived)) return null;
  if (live) return { reason: 'archived', deckName: live.name };
  return { reason: 'deleted', deckName: gone?.name ?? '' };
}

/** One sheet of a linked workbook and the deck it fills. */
export interface WorkbookSheetPlan {
  sheet: XlsxSheet;
  deckId: string;
  isMain: boolean;
}

/**
 * Which deck each sheet fills, the main sheet first. The main sheet keeps the file's own deck id:
 * the sheet its deck last read (`source.sheet_tab`), else, when that sheet is gone (renamed), the
 * first sheet with no deck of its own, else the first sheet. Every other sheet's deck id comes from
 * its name. A reader that gives only the first sheet fills the main deck alone.
 */
export function planWorkbookSheets(
  state: CollectionState,
  sheets: readonly XlsxSheet[],
  mainDeckId: string,
  seed: string,
): WorkbookSheetPlan[] {
  const first = sheets[0];
  if (!first) return [];
  if (first.firstSheetOnly) return [{ sheet: first, deckId: mainDeckId, isMain: true }];
  const mainDeck = state.decks.get(mainDeckId) ?? state.deletedDecks.get(mainDeckId);
  const synced = mainDeck?.source?.sheet_tab;
  const known = (s: XlsxSheet) =>
    state.decks.has(workbookSheetDeckId(seed, s.name)) ||
    state.deletedDecks.has(workbookSheetDeckId(seed, s.name));
  const main =
    synced === undefined
      ? first
      : (sheets.find((s) => s.name === synced) ?? sheets.find((s) => !known(s)));
  const plans = sheets.map((sheet) => ({
    sheet,
    deckId: sheet === main ? mainDeckId : workbookSheetDeckId(seed, sheet.name),
    isMain: sheet === main,
  }));
  return plans.sort((a, b) => Number(b.isMain) - Number(a.isMain));
}

/**
 * Decks of a linked workbook whose sheet is gone: they read a named sheet, and this pull fills no
 * deck with their id. Archived decks are left alone.
 */
export function removedSheetDecks(
  state: CollectionState,
  kind: SourceKind,
  externalId: string,
  plans: readonly WorkbookSheetPlan[],
): Deck[] {
  if (plans.some((p) => p.sheet.firstSheetOnly)) return [];
  const filled = new Set(plans.map((p) => p.deckId));
  return decksOfLinkedFile(state, kind, externalId).filter(
    (d) => !d.archived && d.source?.sheet_tab !== undefined && !filled.has(d.id),
  );
}

/**
 * Archives the notes of decks whose sheet was deleted, through the archive preview (C9), like a
 * deleted Google Sheet tab: asked first when someone can be asked, else held with a warning and
 * asked again on the next refresh. The decks stay.
 */
export async function archiveRemovedSheetDecks(
  ctx: SourceRunContext,
  decks: readonly Deck[],
  nowMs: number,
): Promise<{ notesTouched: number; warnings: SourceWarning[] }> {
  const warnings: SourceWarning[] = [];
  let notesTouched = 0;
  for (const deck of decks) {
    const noteIds: string[] = [];
    for (const note of ctx.getState().notes.values()) {
      if (note.deck_id === deck.id && !note.archived) noteIds.push(note.id);
    }
    const request = { sourceName: deck.name, notesArchived: noteIds.length };
    const held = await archiveHoldReason(ctx, request); // NOSONAR (S9382)
    if (held) {
      warnings.push({ code: 'archive_held', message: `Its sheet was deleted. ${held}` });
      continue;
    }
    if (noteIds.length === 0) continue;
    const factory = ctx.getEventFactory();
    ctx.emitEvents(noteIds.map((id) => factory.create('NoteArchived', { note_id: id }, nowMs)));
    notesTouched += noteIds.length;
  }
  return { notesTouched, warnings };
}

/** True when two sheets have the same column names (trailing blanks ignored). */
export function sameHeaderRow(
  a: readonly (readonly string[])[] | undefined,
  b: readonly (readonly string[])[],
): boolean {
  const left = (a?.[0] ?? []).map((h) => h.trim());
  const right = (b[0] ?? []).map((h) => h.trim());
  while (left.at(-1) === '') left.pop();
  while (right.at(-1) === '') right.pop();
  return left.length > 0 && left.length === right.length && left.every((h, i) => h === right[i]);
}

/** What a sheet's new deck starts with: the main sheet's choices when the headers match. */
export interface SheetDeckDefaults {
  noteTypeId?: string;
  language?: string;
  columnMap?: SourceColumnMapping[];
}

/** A sheet's warnings, named by the sheet, for a workbook that has several decks. */
export function prefixSheetWarnings(sheet: string, warnings: SourceWarning[]): SourceWarning[] {
  return warnings.map((w) => ({ ...w, message: `"${sheet}": ${w.message}` }));
}
