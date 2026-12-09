import {
  createEventFactory,
  createHlcState,
  decodeUtf8,
  escapeDelimitedCell,
  type CollectionState,
  type EventFactory,
  type KnownEvent,
} from '@flash/core';
import { canCreateOrImportDeck, type EntitlementState } from '@flash/core/license';
import type { PickedFile, PlatformServices } from '@flash/platform';
import { describeImportWarnings } from '../import/importWarnings.ts';
import { putMediaListTracked } from '../state/recentMedia.ts';

/**
 * One-shot import of a file picked from OneDrive or Dropbox (§15 Phase 12): `.csv` / `.tsv` / `.xlsx` become a
 * new deck, `.flashpkg` imports exactly like Library > Import .flashpkg. Loaded with the picker.
 */
export interface PickedFileImportContext {
  platform: PlatformServices;
  state: CollectionState;
  entitlement: EntitlementState;
  getEventFactory: () => EventFactory;
  emitEvents: (events: readonly KnownEvent[]) => void;
  createDeck: (name: string, noteTypeId: string, language: string) => string;
  /** Note type and language for a new deck made from a spreadsheet. */
  noteTypeId: string;
  language: string;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

function activeDeckCount(state: CollectionState): number {
  let count = 0;
  for (const deck of state.decks.values()) if (!deck.archived) count += 1;
  return count;
}

/** Trimmed first: a spreadsheet cell has no quotes, so every `.xlsx` path trims it (C17). */
function csvField(raw: string): string {
  const value = raw.trim();
  return escapeDelimitedCell(value, ',');
}

/** Serializes an `.xlsx` grid as CSV so it takes the same import path as a `.csv` file. */
export function gridToCsv(grid: readonly (readonly string[])[]): string {
  return grid.map((row) => row.map(csvField).join(',')).join('\n');
}

/**
 * Reads the first sheet of an `.xlsx` file being imported. The phone shells have no Excel reader
 * yet, so it says so instead of parsing; linked files check the same thing (C21).
 */
export async function readXlsxGrid(
  platform: PlatformServices,
  name: string,
  bytes: Uint8Array,
): Promise<string[][]> {
  const adapter = await platform.getLocalFolderSources();
  if (adapter.canParseXlsx && !adapter.canParseXlsx()) {
    throw new Error(
      `Excel files can't be read on this device. Save "${name}" as CSV in Excel and import that instead.`,
    );
  }
  return adapter.parseXlsxBytes(bytes);
}

/** One sheet of a workbook being imported. */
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

/**
 * The sheets of an `.xlsx` file being imported that hold anything, in workbook order: each becomes
 * its own deck. A reader that gives only the first sheet gives one, named "Sheet1".
 */
export async function readXlsxSheets(
  platform: PlatformServices,
  name: string,
  bytes: Uint8Array,
): Promise<XlsxSheet[]> {
  const adapter = await platform.getLocalFolderSources();
  if (!adapter.parseXlsxSheets || (adapter.canParseXlsx && !adapter.canParseXlsx())) {
    const rows = await readXlsxGrid(platform, name, bytes);
    return [{ name: 'Sheet1', rows, firstSheetOnly: true }];
  }
  return (await adapter.parseXlsxSheets(bytes)).filter((s) => sheetHasCells(s.rows));
}

/** `words.xlsx` + sheet "Verbs" -> "words – Verbs"; a one-sheet workbook keeps the file's name. */
export function workbookDeckName(base: string, sheet: string, sheetCount: number): string {
  return sheetCount > 1 ? `${base} – ${sheet}` : base;
}

async function importSpreadsheet(
  picked: PickedFile,
  ctx: PickedFileImportContext,
  provider: string,
): Promise<string> {
  const noteType = ctx.state.noteTypes.get(ctx.noteTypeId);
  if (!noteType) throw new Error('Choose a note type for the new deck.');

  const ext = extensionOf(picked.name);
  // Each sheet of a workbook with anything in it is its own deck.
  const tables =
    ext === '.xlsx'
      ? (await readXlsxSheets(ctx.platform, picked.name, picked.bytes)).map((s) => ({
          sheet: s.name,
          text: gridToCsv(s.rows),
          firstSheetOnly: s.firstSheetOnly === true,
        }))
      : [{ sheet: '', text: decodeUtf8(picked.bytes), firstSheetOnly: false }];
  const gate = canCreateOrImportDeck(
    activeDeckCount(ctx.state) + Math.max(0, tables.length - 1),
    ctx.entitlement,
  );
  if (!gate.allowed) throw new Error(gate.reason ?? 'Free tier deck limit reached.');
  const { buildEventsFromCsv } = await import('@flash/core/csv');
  const baseName =
    picked.name.slice(0, picked.name.length - ext.length).trim() || `${provider} Deck`;
  const build = (text: string, deckId: string, eventFactory: EventFactory) =>
    buildEventsFromCsv(text, {
      deckId,
      noteType,
      eventFactory,
      ...(ext === '.tsv' ? { delimiter: '\t' as const } : {}),
      existingNotes: ctx.state.notes.values(),
    });
  // Parse first with a throwaway factory (no sequence numbers used), so a table that fails to
  // parse or holds no notes never leaves an empty deck behind.
  const dryRunFactory = createEventFactory('dry-run', 0, createHlcState('dry-run', Date.now()));
  const filled = tables.filter(
    (t) => build(t.text, 'cloud-import-dry-run', dryRunFactory).importedCount > 0,
  );
  if (filled.length === 0) {
    throw new Error(`"${picked.name}" has no notes to import, so no deck was created.`);
  }
  let imported = 0;
  let warnings = 0;
  const names: string[] = [];
  for (const table of filled) {
    const deckName = workbookDeckName(baseName, table.sheet, filled.length);
    const deckId = ctx.createDeck(deckName, noteType.id, ctx.language);
    const result = build(table.text, deckId, ctx.getEventFactory());
    if (result.events.length > 0) ctx.emitEvents(result.events);
    imported += result.importedCount;
    warnings += result.warnings.length;
    names.push(`"${deckName}"`);
  }
  const warn = warnings > 0 ? ` (${warnings} warning(s))` : '';
  const into =
    names.length > 1 ? `${names.length} decks, one per sheet: ${names.join(', ')}` : names[0];
  const firstOnly = tables.some((t) => t.firstSheetOnly) ? ` ${FIRST_SHEET_ONLY_NOTICE}` : '';
  return `Imported ${imported} note(s) from ${provider} into ${into}${warn}.${firstOnly}`;
}

async function importPackage(
  picked: PickedFile,
  ctx: PickedFileImportContext,
  provider: string,
): Promise<string> {
  const { importFlashpkg } = await import('@flash/core/flashpkg');
  const result = importFlashpkg(picked.bytes, ctx.state, ctx.getEventFactory());
  const netNewDecks = Math.max(0, result.decksImported - result.upgradedDecks);
  if (netNewDecks > 0) {
    const gate = canCreateOrImportDeck(
      activeDeckCount(ctx.state) + netNewDecks - 1,
      ctx.entitlement,
    );
    if (!gate.allowed) throw new Error(gate.reason ?? 'Free tier deck limit reached.');
  }
  await putMediaListTracked(ctx.platform.storage, result.extractedMedia);
  if (result.events.length > 0) ctx.emitEvents(result.events);
  return `Imported "${result.manifest.name}" from ${provider} (${result.decksImported} deck(s), ${result.notesImported} note(s), ${result.pagesImported} page(s)).${describeImportWarnings(result.warnings)}`;
}

/**
 * Imports one file picked from a cloud drive (OneDrive or Dropbox) and returns the status line to
 * show. `provider` names the drive in messages and in a new deck's fallback name.
 */
export async function importPickedCloudFile(
  picked: PickedFile,
  ctx: PickedFileImportContext,
  provider: string,
): Promise<string> {
  const ext = extensionOf(picked.name);
  if (ext === '.flashpkg') return importPackage(picked, ctx, provider);
  if (ext === '.csv' || ext === '.tsv' || ext === '.xlsx')
    return importSpreadsheet(picked, ctx, provider);
  throw new Error(`"${picked.name}" is not a .csv, .tsv, .xlsx or .flashpkg file.`);
}
