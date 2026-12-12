import {
  BUILTIN_NOTE_TYPE_IDS,
  FLASH_NAMESPACE_UUID,
  uuidv5,
  type Deck,
  type KnownEvent,
  type NoteType,
  type SourceRef,
} from '@flash/core';
import { parseDelimitedText } from '@flash/core/csv';
import {
  applyCardIdsToGridAndSerialize,
  diffTabularSource,
  filterSafeWriteBackCells,
  inferPresetNoteTypeId,
  sha256Hex,
  sha256String,
} from '@flash/core/sources';
import type {
  CachedLocalFileEntry,
  LinkedLocalFolder,
  ScannedLocalFileDescriptor,
  LocalFolderSourcesAdapter,
  PendingXlsxReconciliation,
  SourceWarning,
} from '@flash/platform';
import { putMediaTracked } from '../state/recentMedia.ts';
import { archivedDeckRefreshMessage } from './cloudFileSource.ts';
import { decodeText } from './decodeText.ts';
import { deckLimitReason } from './deckLimit.ts';
import { resolveNoteType, type SourceRunContext } from './sourcesRegistry.ts';
import {
  archiveRemovedSheetDecks,
  deletedDeck,
  deletedDeckRefreshMessage,
  FIRST_SHEET_ONLY_NOTICE,
  linkedFileSkip,
  planWorkbookSheets,
  namedSheets,
  readXlsxSheets,
  removedSheetDecks,
  sameHeaderRow,
  workbookDeckName,
  type SheetDeckDefaults,
  type WorkbookSheetPlan,
  type XlsxSheet,
} from './workbookSheets.ts';

/**
 * A linked local folder's `.csv` / `.tsv` / `.xlsx` file (§3.2): each non-empty sheet of a
 * workbook refreshes into its own deck (owner, 8 Dec 2026), a `.csv` / `.tsv` into one. Split out
 * of `scanSingleLocalFolder`.
 */

/** What one folder scan shares with each of its table files. */
export interface FolderTableScan {
  folder: LinkedLocalFolder;
  ctx: SourceRunContext;
  adapter: LocalFolderSourcesAdapter;
  canWrite: boolean;
  nowMs: number;
  warnings: SourceWarning[];
  pendingReconciliations: PendingXlsxReconciliation[];
  /** Decks this scan created; `ctx.getState()` may not show them yet (C14). */
  scanDecks: Set<string>;
  /** Linking the folder: decks the user deleted come back. */
  relink: boolean;
  renameMap?: Readonly<Record<string, string>>;
  /** The deck `renameMap` answers; other sheets with likely renames stay held. */
  renameDeckId?: string;
}

/** One table file's scan, shared by its sheets. */
interface FileRun {
  scan: FolderTableScan;
  file: ScannedLocalFileDescriptor;
  externalId: string;
  baseName: string;
  isXlsx: boolean;
  several: boolean;
  delimiter: ',' | '\t';
  contentHash: string;
  /**
   * A `.csv` / `.tsv` file's line ending and byte order mark, kept by Card ID write-back. A
   * UTF-16 file is written back as UTF-8 with a byte order mark (the adapters write UTF-8).
   */
  format?: { lineEnding: '\n' | '\r\n'; bom: boolean };
  main?: { rows: string[][]; noteTypeId: string; language: string };
  /** The cache entry once the main sheet lands, else undefined. */
  entry?: CachedLocalFileEntry;
  held: boolean;
  /** A sheet was skipped as archived or past the deck limit: read the file again next scan. */
  deferred: boolean;
  notesTouched: number;
  updated: boolean;
}

/** A warning on the file, named by its sheet when the workbook has several decks. */
function fileWarning(
  run: FileRun,
  sheet: string,
  w: { code: string; message: string; row?: number; header?: string },
): SourceWarning {
  return {
    code: w.code,
    message: run.several ? `"${sheet}": ${w.message}` : w.message,
    file: run.file.relativePath,
    ...(w.row !== undefined ? { row: w.row } : {}),
    ...(w.header !== undefined ? { header: w.header } : {}),
  };
}

function sheetDeckName(run: FileRun, plan: WorkbookSheetPlan): string {
  return workbookDeckName(run.baseName, plan.sheet.name, run.several ? 2 : 1);
}

/**
 * The sheet a deck reads (`SourceRef.sheet_tab`), for workbooks: a renamed or deleted sheet is
 * noticed. A reader that gives only the first sheet keeps what the deck had.
 */
function sheetTabOf(
  run: FileRun,
  plan: WorkbookSheetPlan,
  existingDeck: Deck | undefined,
): { sheet_tab?: string } {
  if (!run.isXlsx) return {};
  const tab = plan.sheet.firstSheetOnly ? existingDeck?.source?.sheet_tab : plan.sheet.name;
  return tab === undefined ? {} : { sheet_tab: tab };
}

/** The deck's note type and language, else the sheet's defaults, else guessed from its headers. */
function sheetShape(
  run: FileRun,
  plan: WorkbookSheetPlan,
  existingDeck: Deck | undefined,
): { noteType: NoteType; language: string } {
  const grid = plan.sheet.rows;
  const defaults = sheetDefaults(run, plan);
  const inferred = inferPresetNoteTypeId(
    grid[0] ?? [],
    defaults.noteTypeId ?? BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    grid.slice(1),
  );
  const state = run.scan.ctx.getState();
  const noteType = resolveNoteType(
    state,
    existingDeck?.note_type_id ?? defaults.noteTypeId ?? inferred.noteTypeId,
  );
  return { noteType, language: existingDeck?.language ?? defaults.language ?? inferred.language };
}

/** The sheets of a table file: each non-empty sheet of a workbook, else the file as one sheet. */
async function readFolderSheets(run: FileRun, bytes: Uint8Array): Promise<XlsxSheet[]> {
  if (run.isXlsx) {
    const sheets = await readXlsxSheets(run.scan.ctx.platform, run.file.name, bytes, 'link');
    if (sheets[0]?.firstSheetOnly) {
      run.scan.warnings.push({
        code: 'first_sheet_only',
        message: FIRST_SHEET_ONLY_NOTICE,
        file: run.file.relativePath,
      });
    }
    // Like a linked cloud file: a sheet with no column names is dropped, with a warning.
    const named = namedSheets(sheets);
    for (const w of named.warnings) run.scan.warnings.push({ ...w, file: run.file.relativePath });
    return named.sheets;
  }
  // Not UTF-8 or UTF-16: the file's notes are left alone and it isn't cached (UIB-01).
  const decoded = decodeText(bytes, run.file.name);
  if (!decoded.ok) {
    run.scan.warnings.push({
      code: 'text_encoding',
      message: decoded.message,
      file: run.file.relativePath,
    });
    return [];
  }
  run.format = { lineEnding: decoded.lineEnding, bom: decoded.bom };
  const parsed = parseDelimitedText(decoded.text, { delimiter: run.delimiter });
  run.delimiter = parsed.delimiter;
  const rows = parsed.headers.length > 0 ? [parsed.headers, ...parsed.rows] : [];
  return rows.length > 0 ? [{ name: '', rows }] : [];
}

/**
 * Why a sheet is not read: its deck is archived, or was deleted (until the folder is linked
 * again), or a new deck would pass the deck limit. `undefined` to read it.
 */
function folderSheetSkip(run: FileRun, plan: WorkbookSheetPlan): SourceWarning | undefined {
  const { scan } = run;
  const state = scan.ctx.getState();
  const deck = state.decks.get(plan.deckId);
  if (deck?.archived)
    return { code: 'deck_archived', message: archivedDeckRefreshMessage(deck.name) };
  if (deck || scan.scanDecks.has(plan.deckId)) return undefined;
  const gone = deletedDeck(state, plan.deckId);
  if (gone && !scan.relink) {
    return { code: 'deck_deleted', message: deletedDeckRefreshMessage(gone.name) };
  }
  // A new deck: checked before any Card ID write-back touches the file.
  const reason = deckLimitReason(scan.ctx.entitlement, state, [plan.deckId], scan.scanDecks);
  if (reason) return { code: 'deck_limit', message: reason };
  scan.scanDecks.add(plan.deckId);
  return undefined;
}

function sheetDefaults(run: FileRun, plan: WorkbookSheetPlan): SheetDeckDefaults {
  const cached = run.scan.folder.files[run.file.relativePath];
  if (plan.isMain) {
    return {
      ...(cached?.noteTypeId !== undefined ? { noteTypeId: cached.noteTypeId } : {}),
      ...(cached?.language !== undefined ? { language: cached.language } : {}),
    };
  }
  const main = run.main;
  if (!main || !sameHeaderRow(main.rows, plan.sheet.rows)) return {};
  return { noteTypeId: main.noteTypeId, language: main.language };
}

/** Reads the relative media a sheet names into storage; `MediaAdded` for new blobs. */
async function loadRelativeMedia(
  run: FileRun,
  paths: readonly string[],
): Promise<{ mediaPathMap: Record<string, string>; mediaEvents: KnownEvent[] }> {
  const { scan } = run;
  const mediaPathMap: Record<string, string> = {};
  const mediaEvents: KnownEvent[] = [];
  const factory = scan.ctx.getEventFactory();
  for (const relMedia of paths) {
    // One file at a time, right after it is fetched or read.
    const loaded = await scan.adapter.readRelativeMedia(
      scan.folder.id,
      run.file.relativePath,
      relMedia,
    ); // NOSONAR (S9382)
    if (!loaded) continue;
    const mHash = sha256Hex(loaded.bytes);
    const blob = { hash: mHash, mime: loaded.mime, bytes: loaded.bytes };
    await putMediaTracked(scan.ctx.platform.storage, blob); // NOSONAR (S9382)
    mediaPathMap[relMedia] = `media:${mHash}`;
    if (!scan.ctx.getState().media.has(mHash)) {
      const media = {
        hash: mHash,
        ext: loaded.ext,
        mime: loaded.mime,
        size: loaded.bytes.byteLength,
      };
      mediaEvents.push(factory.create('MediaAdded', { media }, scan.nowMs));
    }
  }
  return { mediaPathMap, mediaEvents };
}

/** A held rename review applies only to the deck it was asked for. */
function sheetRenameMap(
  run: FileRun,
  deckId: string,
): Readonly<Record<string, string>> | undefined {
  const { renameMap, renameDeckId } = run.scan;
  return renameDeckId === undefined || renameDeckId === deckId ? renameMap : undefined;
}

/** `.csv` / `.tsv` Card ID write-back when the folder may be written; returns the file's new state. */
async function writeBackCardIds(
  run: FileRun,
  grid: string[][],
  diff: ReturnType<typeof diffTabularSource>,
  noteType: ReturnType<typeof resolveNoteType>,
): Promise<{ hash: string; size: number; mtime: number }> {
  const { scan, file } = run;
  const unchanged = { hash: run.contentHash, size: file.size, mtime: file.lastModified };
  if (diff.writeBackPlan.cells.length === 0) return unchanged;
  const guarded = filterSafeWriteBackCells(diff.writeBackPlan, grid, noteType);
  if (guarded.safeCells.length === 0) return unchanged;
  const nextText = applyCardIdsToGridAndSerialize(
    grid,
    run.delimiter,
    guarded,
    diff.writeBackPlan,
    run.format,
  );
  await scan.adapter.writeFileText(scan.folder.id, file.relativePath, nextText);
  return {
    hash: sha256String(nextText),
    size: new TextEncoder().encode(nextText).byteLength,
    mtime: Date.now(),
  };
}

/** Diffs and applies one sheet into its deck; a likely rename holds it for reconciliation. */
async function pullFolderSheet(run: FileRun, plan: WorkbookSheetPlan): Promise<void> {
  const { scan, file } = run;
  const { ctx, folder, nowMs } = scan;
  const state = ctx.getState();
  const factory = ctx.getEventFactory();
  const grid = plan.sheet.rows;
  const deckId = plan.deckId;
  const existingDeck = state.decks.get(deckId);
  const { noteType, language } = sheetShape(run, plan, existingDeck);
  if (plan.isMain) run.main = { rows: grid, noteTypeId: noteType.id, language };
  const renameMap = sheetRenameMap(run, deckId);
  const allowCsvWriteBack = !run.isXlsx && folder.writeCardIds && scan.canWrite;
  const diffOf = (mediaPathMap?: Record<string, string>) =>
    diffTabularSource({
      deckId,
      noteType,
      state,
      eventFactory: factory,
      grid,
      identityMode: run.isXlsx ? 'sort_key' : 'card_id',
      canWriteBack: allowCsvWriteBack,
      allowRelativeMediaPaths: true,
      ...(mediaPathMap ? { mediaPathMap } : {}),
      ...(renameMap !== undefined ? { renameMap } : {}),
      nowMs,
    });

  // First pass to discover any relative media paths.
  let diff = diffOf();
  const media = await loadRelativeMedia(run, diff.referencedRelativeMediaPaths);
  if (Object.keys(media.mediaPathMap).length > 0) diff = diffOf(media.mediaPathMap);

  // A workbook sheet with potential renames waits until the user resolves them.
  if (run.isXlsx && diff.reconciliationCandidates && !renameMap) {
    scan.pendingReconciliations.push({
      folderId: folder.id,
      relativePath: file.relativePath,
      deckId,
      deckName: existingDeck?.name ?? sheetDeckName(run, plan),
      missingNotes: diff.reconciliationCandidates.missingNotes,
      addedRows: diff.reconciliationCandidates.addedRows,
    });
    run.held = true;
    return;
  }

  const written = allowCsvWriteBack
    ? await writeBackCardIds(run, grid, diff, noteType)
    : { hash: run.contentHash, size: file.size, mtime: file.lastModified };
  const sourceRef: SourceRef = {
    kind: 'local_file',
    external_id: run.externalId,
    ...sheetTabOf(run, plan, existingDeck),
    read_only: run.isXlsx || !allowCsvWriteBack,
    content_hash: written.hash,
    last_synced_at: nowMs,
  };
  const deckEvent = existingDeck
    ? factory.create(
        'SourceLinked',
        { target_kind: 'deck', target_id: deckId, source: sourceRef },
        nowMs,
      )
    : factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: sheetDeckName(run, plan),
          note_type_id: noteType.id,
          language,
          source: sourceRef,
          created_at: nowMs,
        },
        nowMs,
      );
  ctx.emitEvents([...media.mediaEvents, deckEvent, ...diff.events]);
  for (const w of diff.warnings) scan.warnings.push(fileWarning(run, plan.sheet.name, w));
  run.notesTouched +=
    diff.stats.added + diff.stats.updated + diff.stats.archived + diff.stats.restored;
  run.updated = true;
  if (plan.isMain) {
    run.entry = {
      relativePath: file.relativePath,
      kind: file.kind,
      lastModified: written.mtime,
      size: written.size,
      contentHash: written.hash,
      deckId,
      noteTypeId: noteType.id,
      language,
    };
  }
}

/** The row warning for a file left alone because its decks are archived or deleted. */
function linkedFileSkipWarning(
  skip: NonNullable<ReturnType<typeof linkedFileSkip>>,
): SourceWarning {
  if (skip.reason === 'archived') {
    return { code: 'deck_archived', message: archivedDeckRefreshMessage(skip.deckName) };
  }
  return { code: 'deck_deleted', message: deletedDeckRefreshMessage(skip.deckName) };
}

/** Caches the file: the main sheet's deck and choices, else the ones it had. */
function cacheTableFile(run: FileRun, mainDeckId: string): void {
  const { folder } = run.scan;
  const { file, contentHash } = run;
  const cached = folder.files[file.relativePath];
  folder.files[file.relativePath] = run.entry ?? {
    relativePath: file.relativePath,
    kind: file.kind,
    lastModified: file.lastModified,
    size: file.size,
    contentHash,
    deckId: mainDeckId,
    ...(cached?.noteTypeId !== undefined ? { noteTypeId: cached.noteTypeId } : {}),
    ...(cached?.language !== undefined ? { language: cached.language } : {}),
  };
}

/**
 * Scans one table file of a linked folder into its decks. A file whose decks are all archived, or
 * whose deck was deleted (until the folder is linked again), is left alone before it is parsed;
 * it isn't cached, so it is read again once a deck is back in study. A sheet held for rename
 * reconciliation leaves the file uncached too, so the next scan asks again.
 */
export async function scanFolderTable(
  scan: FolderTableScan,
  file: ScannedLocalFileDescriptor,
  bytes: Uint8Array,
  contentHash: string,
): Promise<{ notesTouched: number; updated: boolean }> {
  const { folder, ctx } = scan;
  const none = { notesTouched: 0, updated: false };
  const cached = folder.files[file.relativePath];
  const seed = `local:${folder.id}:${file.relativePath}`;
  const mainDeckId = cached?.deckId ?? uuidv5(FLASH_NAMESPACE_UUID, seed);
  const externalId = `${folder.id}:${file.relativePath}`;
  const skip = linkedFileSkip(ctx.getState(), mainDeckId, 'local_file', externalId, scan.relink);
  if (skip) {
    scan.warnings.push({ ...linkedFileSkipWarning(skip), file: file.relativePath });
    return none;
  }
  const run: FileRun = {
    scan,
    file,
    externalId,
    baseName: file.name.replace(/\.(csv|tsv|xlsx)$/i, ''),
    isXlsx: file.kind === 'xlsx',
    several: false,
    delimiter: file.kind === 'tsv' ? '\t' : ',',
    contentHash,
    held: false,
    deferred: false,
    notesTouched: 0,
    updated: false,
  };
  const sheets = await readFolderSheets(run, bytes);
  if (sheets.length === 0) return none;
  const plans = planWorkbookSheets(ctx.getState(), sheets, mainDeckId, seed);
  run.several = plans.length > 1;
  for (const plan of plans) {
    const skipped = folderSheetSkip(run, plan);
    // One sheet at a time: each pull reads the state the last one wrote.
    if (skipped) {
      // A deleted deck waits for a relink; an archived or limited one is read again next scan.
      if (skipped.code !== 'deck_deleted') run.deferred = true;
      scan.warnings.push(fileWarning(run, plan.sheet.name, skipped));
    } else await pullFolderSheet(run, plan); // NOSONAR (S9382)
  }
  const removed = removedSheetDecks(ctx.getState(), 'local_file', externalId, plans);
  const archived = await archiveRemovedSheetDecks(ctx, removed, scan.nowMs);
  for (const w of archived.warnings) scan.warnings.push({ ...w, file: file.relativePath });
  run.notesTouched += archived.notesTouched;
  // A held or skipped sheet, or a deleted-sheet archive: not cached, so the next scan asks again.
  if (!run.held && !run.deferred && archived.warnings.length === 0) cacheTableFile(run, mainDeckId);
  return { notesTouched: run.notesTouched, updated: run.updated || archived.notesTouched > 0 };
}
