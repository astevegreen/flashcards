import {
  BUILTIN_NOTE_TYPE_IDS,
  FLASH_NAMESPACE_UUID,
  uuidv5,
  type CollectionState,
  type Deck,
  type DeckCreatedPayload,
  type EventFactory,
  type KnownEvent,
  type NoteType,
  type SourceColumnMapping,
  type SourceRef,
} from '@flash/core';
import { parseDelimitedText } from '@flash/core/csv';
import { diffTabularSource, inferPresetNoteTypeId, sha256Hex } from '@flash/core/sources';
import type {
  LinkedFileSkipReason,
  PendingXlsxReconciliation,
  PickedFile,
  PlatformServices,
  SourcesRegistry,
  SourceSyncStatus,
  SourceWarning,
} from '@flash/platform';
import {
  isArchiveCancel,
  isOnline,
  loadSourcesRegistry,
  resolveNoteType,
  saveSourcesRegistry,
  type SourceRefreshSummary,
  type SourceRunContext,
  withSourcesLock,
} from './sourcesRegistry.ts';
import { deckLimitReason } from './deckLimit.ts';
import { decodeTextOrThrow } from './decodeText.ts';
import {
  archiveRemovedSheetDecks,
  deletedDeck,
  deletedDeckRefreshMessage,
  FIRST_SHEET_ONLY_NOTICE,
  linkedFileSkip,
  planWorkbookSheets,
  prefixSheetWarnings,
  namedSheets,
  readLinkedWorkbook,
  removedSheetDecks,
  sameHeaderRow,
  workbookDeckName,
  type SheetDeckDefaults,
  type WorkbookSheetPlan,
  type XlsxSheet,
} from './workbookSheets.ts';

/**
 * Linked cloud FILES (§3.1, §15 Phase 12): one `.csv` / `.tsv` / `.xlsx` in OneDrive, Dropbox or
 * Google Drive refreshes into one deck. One runner serves all three through a
 * {@link CloudFileProvider}: a cheap metadata call compares the content tag, the file is
 * downloaded only when it changed, rows are matched by their first field (the app never writes to
 * the file), and a likely rename holds the pull for the reconciliation prompt. A file whose deck is
 * archived, or an `.xlsx` this device can't read, is left alone and its row says why.
 */

type CloudFileKind = 'onedrive_file' | 'dropbox_file' | 'google_drive_file';

/** The fields every linked cloud file row has (`LinkedOneDriveSource` and the others). */
export interface CloudFileRow {
  id: string;
  name: string;
  deckId?: string;
  noteTypeId?: string;
  language?: string;
  columnMap?: SourceColumnMapping[];
  columnMapUnsaved?: true;
  contentTag?: string;
  skipReason?: LinkedFileSkipReason;
  lastSyncedAt?: number;
  lastStatus?: SourceSyncStatus;
  lastError?: string;
  warnings?: SourceWarning[];
}

/** The metadata a provider returns before any download. */
export interface CloudFileInfo {
  name: string;
  contentTag?: string;
}

/** Options for linking: the choices made in the column-mapping step. */
export interface CloudFileLinkOptions {
  noteTypeId?: string;
  language?: string;
  columnMap?: SourceColumnMapping[];
}

export interface CloudFileRefreshOptions {
  force?: boolean;
  columnMap?: SourceColumnMapping[];
  /** existing note id -> new first-field value, from the reconciliation prompt. */
  renameMap?: Readonly<Record<string, string>>;
  /** The deck the prompt asked about: other sheets with likely renames stay held. */
  renameDeckId?: string;
  /** Linking the file (not a refresh): a deck the user deleted comes back (owner, 8 Dec 2026). */
  relink?: boolean;
}

export interface CloudFileRefreshResult {
  updated: boolean;
  notesTouched: number;
  warnings: SourceWarning[];
  pending?: PendingXlsxReconciliation;
  /** An `.xlsx` this device cannot read: nothing was downloaded or changed. */
  unreadable?: true;
}

export interface CloudFilePullReady<I, C> {
  client: C;
  info: I;
  nowMs: number;
}

/** What one provider does differently; the runner does the rest. */
export interface CloudFileProvider<
  S extends CloudFileRow,
  I extends CloudFileInfo = CloudFileInfo,
  C = unknown,
  F extends { id: string; name: string } = { id: string; name: string },
> {
  kind: CloudFileKind;
  /** Row id prefix, deck-id seed and `PendingXlsxReconciliation.folderId` prefix (`onedrive:`). */
  prefix: string;
  /** The provider's name in messages ("OneDrive"). */
  label: string;
  /** The provider's file id. */
  idOf(source: S): string;
  rows(registry: SourcesRegistry): S[] | undefined;
  setRows(registry: SourcesRegistry, rows: S[]): void;
  /** Throws when `file` can't be linked; else says whether it is a table or a `.flashpkg`. */
  checkLinkable(file: F): 'table' | 'package';
  newRow(file: F, options: CloudFileLinkOptions | undefined): S;
  /** Row changes when linking a file again (a newer path, a cleared legacy unlink). */
  beforeLink?(registry: SourcesRegistry, source: S, file: F): void;
  /** Opens the provider, or marks the row `permission_required` and returns `null`. */
  open(ctx: SourceRunContext, source: S): Promise<C | null>;
  getInfo(client: C, source: S): Promise<I>;
  download(client: C, source: S, info: I): Promise<PickedFile>;
  /** The file's address to show and store (`SourceRef.uri`), else the row's old one. */
  uriOf(info: I, source: S): string | undefined;
  setUri(source: S, uri: string): void;
  isXlsx(info: I): boolean;
  readTable(platform: PlatformServices, picked: PickedFile): Promise<string[][]>;
  /** Package rows (Drive `.flashpkg`) skip the archived check and pull with `pullPackage`. */
  isPackage?(source: S): boolean;
  pullPackage?(
    source: S,
    ctx: SourceRunContext,
    ready: CloudFilePullReady<I, C>,
    opts?: CloudFileRefreshOptions,
  ): Promise<CloudFileRefreshResult>;
  /** Turns an access failure into row state (true), or lets it throw (false). */
  onAccessError?(source: S, err: unknown): boolean;
}

const TABLE_EXTENSION = /\.(csv|tsv|xlsx)$/i;

export function archivedDeckRefreshMessage(deckName: string): string {
  return `The deck "${deckName}" is archived. Restore it to refresh this source.`;
}

export function excelUnreadableMessage(name: string): string {
  return `Excel files can't be read on this device. Save "${name}" as CSV in Excel and link that instead.`;
}

/** True when this device can read `.xlsx` (the web and PC shells; not the phone shells yet). */
async function canReadExcel(platform: PlatformServices): Promise<boolean> {
  try {
    const adapter = await platform.getLocalFolderSources();
    return adapter.canParseXlsx ? adapter.canParseXlsx() : true;
  } catch {
    return false;
  }
}

/** Throws unless `name` is a `.csv`, `.tsv` or `.xlsx` file. */
export function assertTableFileName(name: string): 'table' {
  if (!TABLE_EXTENSION.test(name)) throw new Error(`"${name}" is not a .csv, .tsv or .xlsx file.`);
  return 'table';
}

/** A table file's name as a deck title (extension removed). */
export function tableDisplayName(name: string): string {
  return name.replace(TABLE_EXTENSION, '');
}

/** Reads a downloaded `.csv` / `.tsv` / `.xlsx` into a grid whose first row is the headers. */
export async function readCloudTable(
  platform: PlatformServices,
  picked: PickedFile,
): Promise<string[][]> {
  const lower = picked.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    // The sheet a refresh puts in the file's main deck: the first with column names, so a blank
    // first sheet doesn't stop the link (each other sheet is its own deck).
    const { sheets } = await readLinkedWorkbookSheets(platform, picked, picked.name);
    return sheets[0]?.rows ?? [];
  }
  if (!lower.endsWith('.csv') && !lower.endsWith('.tsv')) {
    throw new Error(`"${picked.name}" is not a .csv, .tsv or .xlsx file.`);
  }
  // A file that is not UTF-8 or UTF-16 throws, so the row shows the error and no note changes.
  const parsed = parseDelimitedText(decodeTextOrThrow(picked.bytes, picked.name).text, {
    delimiter: lower.endsWith('.tsv') ? '\t' : ',',
  });
  const grid = parsed.headers.length > 0 ? [parsed.headers, ...parsed.rows] : [];
  if ((grid[0] ?? []).every((cell) => cell.trim() === '')) {
    throw new Error(`"${picked.name}" has no column names in its first row.`);
  }
  return grid;
}

/** The deck a file fills: the row's, else one derived from the provider prefix and file id. */
function cloudFileDeckId(prefix: string, fileId: string, deckId?: string): string {
  return deckId ?? uuidv5(FLASH_NAMESPACE_UUID, `${prefix}${fileId}`);
}

/** Leaves the file alone on this refresh, and says why on its row. */
function markSkipped(
  source: CloudFileRow,
  reason: NonNullable<CloudFileRow['skipReason']>,
  message: string,
): void {
  source.lastStatus = 'idle';
  source.lastError = message;
  source.skipReason = reason;
}

export function markCloudFileSynced(source: CloudFileRow, nowMs: number): void {
  source.lastSyncedAt = nowMs;
  source.lastStatus = 'synced';
  delete source.lastError;
  delete source.skipReason;
}

/** The row can't be refreshed until access is given; an older skip reason no longer applies. */
export function markPermissionRequired(source: CloudFileRow, message: string): void {
  source.lastStatus = 'permission_required';
  source.lastError = message;
  delete source.skipReason;
}

/**
 * Leaves a table row alone and says so on the row (returns true) when its deck is archived, or was
 * deleted and this is not a link (owner, 8 Dec 2026), and no other sheet's deck is in study.
 * Package rows are never skipped here: their decks are checked by the import.
 */
export function skipIfArchived<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(p: CloudFileProvider<S, I, C, F>, source: S, state: CollectionState, relink = false): boolean {
  if (p.isPackage?.(source)) return false;
  const fileId = p.idOf(source);
  const mainDeckId = cloudFileDeckId(p.prefix, fileId, source.deckId);
  const skip = linkedFileSkip(state, mainDeckId, p.kind, fileId, relink);
  if (!skip) return false;
  const message =
    skip.reason === 'archived'
      ? archivedDeckRefreshMessage(skip.deckName)
      : deletedDeckRefreshMessage(skip.deckName);
  markSkipped(source, skip.reason, message);
  return true;
}

function unchangedResult(source: CloudFileRow): CloudFileRefreshResult {
  return { updated: false, notesTouched: 0, warnings: source.warnings ?? [] };
}

/**
 * Everything a refresh decides before downloading: an archived deck, offline, no access, an
 * unchanged content tag, or an `.xlsx` this device can't read end it with `result`.
 */
async function preparePull<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  source: S,
  ctx: SourceRunContext,
  opts: CloudFileRefreshOptions | undefined,
): Promise<{ result: CloudFileRefreshResult } | CloudFilePullReady<I, C>> {
  const unchanged = unchangedResult(source);
  const isPackage = p.isPackage?.(source) ?? false;
  // Before any network call, so the row keeps saying why even when the file is unchanged.
  if (skipIfArchived(p, source, ctx.getState(), opts?.relink)) return { result: unchanged };
  if (!isOnline()) {
    source.lastStatus = 'offline';
    return { result: unchanged };
  }
  const client = await p.open(ctx, source);
  if (client === null) return { result: unchanged };

  const nowMs = Date.now();
  const info = await p.getInfo(client, source);
  const tagUnchanged =
    !opts?.force &&
    source.deckId &&
    source.contentTag &&
    !source.columnMapUnsaved &&
    info.contentTag === source.contentTag;
  if (tagUnchanged) {
    markCloudFileSynced(source, nowMs);
    return { result: unchanged };
  }
  // Decide from the name before fetching up to 50 MB this device could not read anyway.
  if (!isPackage && p.isXlsx(info) && !(await canReadExcel(ctx.platform))) {
    markSkipped(source, 'unreadable', excelUnreadableMessage(info.name));
    return { result: { ...unchanged, unreadable: true } };
  }
  return { client, info, nowMs };
}

/**
 * The mapping for this pull: one chosen now, else one chosen here that hasn't reached the deck
 * yet, else the deck's synced one, else the copy kept when it was linked.
 */
function resolveColumnMap(
  source: CloudFileRow,
  opts: CloudFileRefreshOptions | undefined,
  deckSource: SourceRef | undefined,
): SourceColumnMapping[] | undefined {
  return (
    opts?.columnMap ??
    (source.columnMapUnsaved ? source.columnMap : undefined) ??
    deckSource?.column_map ??
    source.columnMap
  );
}

/** The deck's note type and language, else the ones chosen when linking, else guessed. */
function resolveDeckShape(
  state: CollectionState,
  source: SheetDeckDefaults,
  existingDeck: Deck | undefined,
  grid: readonly (readonly string[])[],
): { noteType: NoteType; language: string } {
  const inferred = inferPresetNoteTypeId(
    grid[0] ? [...grid[0]] : [],
    source.noteTypeId ?? BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    grid.slice(1),
  );
  const noteType = resolveNoteType(
    state,
    existingDeck?.note_type_id ?? source.noteTypeId ?? inferred.noteTypeId,
  );
  return { noteType, language: existingDeck?.language ?? source.language ?? inferred.language };
}

/** `DeckCreated` for a new deck, else `SourceLinked` when the deck's source changed. */
function deckEvent(
  factory: EventFactory,
  existingDeck: Deck | undefined,
  created: DeckCreatedPayload & { source: SourceRef },
  nowMs: number,
): KnownEvent | null {
  if (!existingDeck) return factory.create('DeckCreated', created, nowMs);
  const prev = existingDeck.source;
  const next = created.source;
  const sameRef =
    prev?.kind === next.kind &&
    prev.content_hash === next.content_hash &&
    prev.uri === next.uri &&
    prev.sheet_tab === next.sheet_tab &&
    JSON.stringify(prev.column_map ?? null) === JSON.stringify(next.column_map ?? null);
  if (sameRef) return null;
  return factory.create(
    'SourceLinked',
    { target_kind: 'deck', target_id: created.deck_id, source: next },
    nowMs,
  );
}

function toSourceWarnings(
  warnings: ReadonlyArray<{ code: string; message: string; row?: number; header?: string }>,
): SourceWarning[] {
  return warnings.map((w) => ({
    code: w.code,
    message: w.message,
    ...(w.row !== undefined ? { row: w.row } : {}),
    ...(w.header !== undefined ? { header: w.header } : {}),
  }));
}

/**
 * The sheets of a downloaded table: one per non-empty sheet of an `.xlsx` (owner, 8 Dec 2026),
 * else the `.csv` / `.tsv` file as one unnamed sheet. Sheets with no column names are dropped with
 * a warning; a file with none left fails as before.
 */
async function readCloudSheets<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  ctx: SourceRunContext,
  info: I,
  picked: PickedFile,
): Promise<{ sheets: XlsxSheet[]; xlsx: boolean; warnings: SourceWarning[] }> {
  if (!p.isXlsx(info)) {
    return {
      sheets: [{ name: '', rows: await p.readTable(ctx.platform, picked) }],
      xlsx: false,
      warnings: [],
    };
  }
  return { ...(await readLinkedWorkbookSheets(ctx.platform, picked, info.name)), xlsx: true };
}

/**
 * A linked workbook's sheets with column names in their first row, in workbook order, and a
 * warning for each sheet left out; throws when none has any. The refresh reads every one, and the
 * link preview maps the first (the file's main deck), so both pick the same sheet.
 */
export async function readLinkedWorkbookSheets(
  platform: PlatformServices,
  picked: PickedFile,
  displayName: string,
): Promise<{ sheets: XlsxSheet[]; warnings: SourceWarning[] }> {
  const sheets = await readLinkedWorkbook(
    platform,
    picked.name,
    picked.bytes,
    excelUnreadableMessage(displayName),
  );
  const { sheets: named, warnings } = namedSheets(sheets);
  if (named.length === 0) throw new Error(`"${displayName}" has no column names in its first row.`);
  if (sheets[0]?.firstSheetOnly)
    warnings.push({ code: 'first_sheet_only', message: FIRST_SHEET_ONLY_NOTICE });
  return { sheets: named, warnings };
}

/** One linked-file refresh, shared by its sheets. */
interface CloudTableRun<S extends CloudFileRow> {
  source: S;
  ctx: SourceRunContext;
  opts: CloudFileRefreshOptions | undefined;
  kind: CloudFileKind;
  prefix: string;
  fileId: string;
  uri: string | undefined;
  contentHash: string;
  fileName: string;
  /** More than one sheet: deck names and warnings name their sheet. */
  several: boolean;
  xlsx: boolean;
  nowMs: number;
  /** Decks this run is adding, for the free tier's deck limit. */
  pendingDecks: Set<string>;
  warnings: SourceWarning[];
  held: PendingXlsxReconciliation[];
  /** A sheet was skipped (archived, deleted, deck limit): keep the old tag so it is read again. */
  deferred: boolean;
  main?: {
    rows: string[][];
    noteTypeId: string;
    language: string;
    columnMap?: SourceColumnMapping[];
  };
  /** Some sheet's pull landed. */
  applied: boolean;
  updated: boolean;
  notesTouched: number;
}

/**
 * Why a sheet is not pulled: a warning (its deck is archived or deleted, or a new deck would pass
 * the deck limit), or `undefined` to pull it. Linking the file again brings a deleted deck back.
 */
function cloudSheetSkip<S extends CloudFileRow>(
  run: CloudTableRun<S>,
  plan: WorkbookSheetPlan,
): SourceWarning | undefined {
  const state = run.ctx.getState();
  const deck = state.decks.get(plan.deckId);
  if (deck?.archived) {
    run.deferred = true;
    return { code: 'deck_archived', message: archivedDeckRefreshMessage(deck.name) };
  }
  if (deck) return undefined;
  const gone = deletedDeck(state, plan.deckId);
  if (gone && !run.opts?.relink) {
    return { code: 'deck_deleted', message: deletedDeckRefreshMessage(gone.name) };
  }
  const limit = deckLimitReason(run.ctx.entitlement, state, [plan.deckId], run.pendingDecks);
  if (limit) {
    run.deferred = true;
    return { code: 'deck_limit', message: `"${plan.sheet.name}" was not added: ${limit}` };
  }
  run.pendingDecks.add(plan.deckId);
  return undefined;
}

/** A sheet's starting choices: the row's for the main sheet, the main sheet's for the same headers. */
function cloudSheetDefaults<S extends CloudFileRow>(
  run: CloudTableRun<S>,
  plan: WorkbookSheetPlan,
): SheetDeckDefaults {
  if (plan.isMain) {
    const s = run.source;
    return {
      ...(s.noteTypeId !== undefined ? { noteTypeId: s.noteTypeId } : {}),
      ...(s.language !== undefined ? { language: s.language } : {}),
    };
  }
  const main = run.main;
  if (!main || !sameHeaderRow(main.rows, plan.sheet.rows)) return {};
  return {
    noteTypeId: main.noteTypeId,
    language: main.language,
    ...(main.columnMap ? { columnMap: main.columnMap } : {}),
  };
}

/** A held rename review applies only to the deck it was asked for. */
function renameMapFor(
  opts: CloudFileRefreshOptions | undefined,
  deckId: string,
): Readonly<Record<string, string>> | undefined {
  if (!opts?.renameMap) return undefined;
  return opts.renameDeckId === undefined || opts.renameDeckId === deckId
    ? opts.renameMap
    : undefined;
}

/**
 * Diffs and applies one sheet into its deck. Applying a likely rename now would archive the old
 * note (and its review history) and add a new one, so it holds that sheet instead (`run.held`).
 */
function pullCloudSheet<S extends CloudFileRow>(
  run: CloudTableRun<S>,
  plan: WorkbookSheetPlan,
): void {
  const { source, ctx, opts, nowMs } = run;
  const state = ctx.getState();
  const factory = ctx.getEventFactory();
  const grid = plan.sheet.rows;
  const existingDeck = state.decks.get(plan.deckId);
  const defaults = cloudSheetDefaults(run, plan);
  const { noteType, language } = resolveDeckShape(state, defaults, existingDeck, grid);
  // The mapping step covers the main sheet only (owner kept that, #252).
  const columnMap = plan.isMain
    ? resolveColumnMap(source, opts, existingDeck?.source)
    : sheetColumnMap(existingDeck, defaults);
  const renameMap = renameMapFor(opts, plan.deckId);

  // Read-only, so rows are matched by their first field (like a linked local `.xlsx`).
  const diff = diffTabularSource({
    deckId: plan.deckId,
    noteType,
    state,
    eventFactory: factory,
    grid,
    identityMode: 'sort_key',
    canWriteBack: false,
    ...(renameMap ? { renameMap } : {}),
    ...(columnMap ? { columnMap } : {}),
    nowMs,
  });
  if (plan.isMain) {
    run.main = {
      rows: grid,
      noteTypeId: noteType.id,
      language,
      ...(columnMap ? { columnMap } : {}),
    };
  }

  if (existingDeck && diff.reconciliationCandidates && !renameMap) {
    holdCloudSheet(run, plan, existingDeck, diff.reconciliationCandidates);
    return;
  }

  const event = deckEvent(
    factory,
    existingDeck,
    {
      deck_id: plan.deckId,
      name: run.several ? workbookDeckName(source.name, plan.sheet.name, 2) : source.name,
      note_type_id: noteType.id,
      language,
      source: cloudSheetRef(run, plan, existingDeck, columnMap),
      created_at: nowMs,
    },
    nowMs,
  );
  const events: KnownEvent[] = event ? [event, ...diff.events] : [...diff.events];
  if (events.length > 0) ctx.emitEvents(events);

  const warnings = toSourceWarnings(diff.warnings);
  run.warnings.push(...(run.several ? prefixSheetWarnings(plan.sheet.name, warnings) : warnings));
  const notesTouched =
    diff.stats.added + diff.stats.updated + diff.stats.archived + diff.stats.restored;
  run.applied = true;
  run.updated ||= !existingDeck || notesTouched > 0;
  run.notesTouched += notesTouched;
  if (plan.isMain) recordMainSheet(source, plan.deckId, noteType.id, language, columnMap);
}

/**
 * Holds a sheet with likely renames for the reconciliation prompt. A mapping chosen at link time
 * for the main sheet is kept on the row meanwhile, even when other sheets land.
 */
function holdCloudSheet<S extends CloudFileRow>(
  run: CloudTableRun<S>,
  plan: WorkbookSheetPlan,
  existingDeck: Deck,
  candidates: Pick<PendingXlsxReconciliation, 'missingNotes' | 'addedRows'>,
): void {
  run.held.push({
    folderId: `${run.prefix}${run.fileId}`,
    relativePath: run.fileName,
    deckId: plan.deckId,
    deckName: existingDeck.name,
    missingNotes: candidates.missingNotes,
    addedRows: candidates.addedRows,
  });
  const chosen = run.opts?.columnMap;
  if (plan.isMain && chosen) {
    run.source.columnMap = [...chosen];
    run.source.columnMapUnsaved = true;
  }
}

/** Another sheet's mapping: its deck's synced one, else the main sheet's for the same headers. */
function sheetColumnMap(
  existingDeck: Deck | undefined,
  defaults: SheetDeckDefaults,
): SourceColumnMapping[] | undefined {
  return existingDeck?.source?.column_map ?? defaults.columnMap;
}

/** The row keeps the main sheet's deck and choices. */
function recordMainSheet(
  source: CloudFileRow,
  deckId: string,
  noteTypeId: string,
  language: string,
  columnMap: SourceColumnMapping[] | undefined,
): void {
  source.deckId = deckId;
  source.noteTypeId = noteTypeId;
  source.language = language;
  if (columnMap) source.columnMap = [...columnMap];
  delete source.columnMapUnsaved;
}

/**
 * A sheet's deck source. `sheet_tab` is set for workbooks, so a renamed or deleted sheet is
 * noticed; a reader that gives only the first sheet keeps what the deck had.
 */
function cloudSheetRef<S extends CloudFileRow>(
  run: CloudTableRun<S>,
  plan: WorkbookSheetPlan,
  existingDeck: Deck | undefined,
  columnMap: SourceColumnMapping[] | undefined,
): SourceRef {
  let sheetTab: string | undefined;
  if (run.xlsx)
    sheetTab = plan.sheet.firstSheetOnly ? existingDeck?.source?.sheet_tab : plan.sheet.name;
  return {
    kind: run.kind,
    ...(run.uri ? { uri: run.uri } : {}),
    external_id: run.fileId,
    ...(sheetTab !== undefined ? { sheet_tab: sheetTab } : {}),
    read_only: true,
    content_hash: run.contentHash,
    last_synced_at: run.nowMs,
    ...(columnMap ? { column_map: [...columnMap] } : {}),
  };
}

/**
 * Downloads a linked file and applies each sheet into its own deck (a `.csv` / `.tsv` is one
 * sheet). A sheet with likely renamed rows is held for the reconciliation prompt and the content
 * tag stays old, so the next refresh asks again; the other sheets still land. A sheet added later
 * gets a deck; a deleted sheet's notes are archived through the archive preview. A mapping chosen
 * for this pull is kept on the row until it lands on the main deck.
 */
async function pullTable<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  source: S,
  ctx: SourceRunContext,
  opts: CloudFileRefreshOptions | undefined,
  ready: CloudFilePullReady<I, C>,
): Promise<CloudFileRefreshResult> {
  const { client, info, nowMs } = ready;
  const picked = await p.download(client, source, info);
  const book = await readCloudSheets(p, ctx, info, picked);
  const fileId = p.idOf(source);
  const mainDeckId = cloudFileDeckId(p.prefix, fileId, source.deckId);
  const plans = planWorkbookSheets(ctx.getState(), book.sheets, mainDeckId, `${p.prefix}${fileId}`);
  const run: CloudTableRun<S> = {
    source,
    ctx,
    opts,
    kind: p.kind,
    prefix: p.prefix,
    fileId,
    uri: p.uriOf(info, source),
    contentHash: sha256Hex(picked.bytes),
    fileName: picked.name,
    several: plans.length > 1,
    xlsx: book.xlsx,
    nowMs,
    pendingDecks: new Set(),
    warnings: [...book.warnings],
    held: [],
    deferred: false,
    applied: false,
    updated: false,
    notesTouched: 0,
  };
  for (const plan of plans) {
    const skip = cloudSheetSkip(run, plan);
    if (skip)
      run.warnings.push(
        run.several ? (prefixSheetWarnings(plan.sheet.name, [skip])[0] ?? skip) : skip,
      );
    else pullCloudSheet(run, plan);
  }
  const pending = run.held[0];
  if (pending && !run.applied) {
    if (opts?.columnMap) {
      source.columnMap = [...opts.columnMap];
      source.columnMapUnsaved = true;
    }
    return { ...unchangedResult(source), pending };
  }
  const removed = removedSheetDecks(ctx.getState(), p.kind, fileId, plans);
  const archived = await archiveRemovedSheetDecks(ctx, removed, nowMs);
  run.notesTouched += archived.notesTouched;
  run.updated ||= archived.notesTouched > 0;
  run.warnings.push(...archived.warnings);

  if (run.uri) p.setUri(source, run.uri);
  // A held, archived or limited sheet, or a held deleted-sheet archive, keeps the old tag, so the
  // next refresh reads it again. A deleted deck waits for a relink, which reads the file anyway.
  const again = run.held.length > 0 || run.deferred || archived.warnings.length > 0;
  if (info.contentTag && !again) source.contentTag = info.contentTag;
  markCloudFileSynced(source, nowMs);
  source.warnings = run.warnings;
  return {
    updated: run.updated,
    notesTouched: run.notesTouched,
    warnings: source.warnings,
    ...(pending ? { pending } : {}),
  };
}

/**
 * Refreshes one linked file. The content tag is compared first; the file is downloaded and
 * applied only when it changed (or `force`). When some rows went missing and new ones appeared (a
 * likely rename), nothing is applied and `pending` carries the reconciliation prompt; pass its
 * answer back as `renameMap` to apply the pull.
 */
export async function refreshCloudFile<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  source: S,
  ctx: SourceRunContext,
  opts?: CloudFileRefreshOptions,
): Promise<CloudFileRefreshResult> {
  try {
    const ready = await preparePull(p, source, ctx, opts);
    if ('result' in ready) return ready.result;
    if (p.pullPackage && p.isPackage?.(source))
      return await p.pullPackage(source, ctx, ready, opts);
    return await pullTable(p, source, ctx, opts, ready);
  } catch (err) {
    if (p.onAccessError?.(source, err)) return unchangedResult(source);
    throw err;
  }
}

/** Linking stopped because this device has no access to the file (the row says why). */
class NoAccessError extends Error {}

/** A first pull that failed leaves nothing to refresh, so don't keep a row without a deck. */
function recordFailedLink<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  registry: SourcesRegistry,
  source: S,
  err: unknown,
  chosenColumnMap: boolean,
): void {
  if (!source.deckId) {
    p.setRows(
      registry,
      (p.rows(registry) ?? []).filter((s) => s !== source),
    );
    return;
  }
  // No access: the row already says so and offers to reconnect, as a refresh would. Cancel on the
  // archive preview: nothing failed and nothing changed, so the row keeps its last status (Cancel
  // isn't remembered; the next refresh or link asks again).
  if (!(err instanceof NoAccessError) && !isArchiveCancel(err)) {
    source.lastStatus = 'error';
    source.lastError = err instanceof Error ? err.message : String(err);
  }
  // The chosen mapping was already written to this device's copy: keep it winning. Only package
  // pulls ask before archiving (tables hold renames for reconciliation instead), so a Cancel never
  // carries a mapping today; it takes this path anyway so a future table preview can't lose one.
  if (chosenColumnMap) source.columnMapUnsaved = true;
}

/**
 * Links one file as a source and runs the first pull. When the first pull fails, nothing is kept.
 * When it finds likely renamed rows, nothing is applied and `pending` asks the user.
 */
export async function linkCloudFile<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  file: F,
  ctx: SourceRunContext,
  options?: CloudFileLinkOptions,
): Promise<CloudFileLinkResult<S>> {
  return withSourcesLock(async () => {
    const format = p.checkLinkable(file);
    const state = ctx.getState();
    const registry = await loadSourcesRegistry(ctx.platform, state);
    const existing = p.rows(registry)?.find((s) => p.idOf(s) === file.id);
    if (format === 'table') {
      const archived = state.decks.get(cloudFileDeckId(p.prefix, file.id, existing?.deckId));
      if (archived?.archived) {
        throw new Error(
          `The deck "${archived.name}" from this file is archived. Restore it in Decks first.`,
        );
      }
    }
    let source = existing;
    if (!source) {
      source = p.newRow(file, options);
      p.setRows(registry, [...(p.rows(registry) ?? []), source]);
    }
    p.beforeLink?.(registry, source, file);
    if (options?.columnMap) source.columnMap = [...options.columnMap];
    try {
      const res = await refreshCloudFile(p, source, ctx, {
        force: true,
        relink: true,
        ...(options?.columnMap ? { columnMap: options.columnMap } : {}),
      });
      if (source.lastStatus === 'permission_required') {
        throw new NoAccessError(source.lastError ?? 'This file cannot be read here.');
      }
      if (res.unreadable) throw new Error(source.lastError ?? 'This file cannot be read here.');
      await saveSourcesRegistry(ctx.platform, registry);
      return {
        source,
        registry,
        notesTouched: res.notesTouched,
        ...(res.pending ? { pending: res.pending } : {}),
      };
    } catch (err) {
      recordFailedLink(p, registry, source, err, Boolean(options?.columnMap));
      await saveSourcesRegistry(ctx.platform, registry);
      throw err;
    }
  });
}

/** What linking a file returns. */
export interface CloudFileLinkResult<S> {
  source: S;
  registry: SourcesRegistry;
  notesTouched: number;
  pending?: PendingXlsxReconciliation;
}

export type CloudFileRefreshTally = Pick<
  SourceRefreshSummary,
  | 'updatedSources'
  | 'importedNotes'
  | 'warningsCount'
  | 'pendingReconciliations'
  | 'errors'
  | 'skipped'
  | 'cancelled'
>;

/** One provider's part of `refreshAllSources`: one row's failure never stops the others. */
export async function refreshCloudFiles<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  sources: readonly S[],
  ctx: SourceRunContext,
  force: boolean | undefined,
): Promise<CloudFileRefreshTally> {
  const tally: CloudFileRefreshTally = {
    updatedSources: 0,
    importedNotes: 0,
    warningsCount: 0,
    pendingReconciliations: [],
    errors: [],
    skipped: [],
    cancelled: [],
  };
  const refreshOpts = force !== undefined ? { force } : {};
  for (const src of sources) {
    try {
      // One file at a time on purpose: each pull may download up to 50 MB (one buffer at a time
      // on a phone), and the providers throttle bursts of requests from one app.
      const res = await refreshCloudFile(p, src, ctx, refreshOpts); // NOSONAR (S9382)
      tallyRefreshed(tally, src, res);
    } catch (err) {
      tallyFailed(tally, src, err);
    }
  }
  return tally;
}

/** Adds one finished row refresh to the tally. */
function tallyRefreshed(
  tally: CloudFileRefreshTally,
  src: CloudFileRow,
  res: CloudFileRefreshResult,
): void {
  if (res.pending) tally.pendingReconciliations.push(res.pending);
  if (res.updated) tally.updatedSources += 1;
  tally.importedNotes += res.notesTouched;
  tally.warningsCount += res.warnings.length;
  if (src.skipReason || src.lastStatus === 'permission_required') {
    tally.skipped.push(`${src.name}: ${src.lastError ?? 'not refreshed'}`);
  }
}

/** Adds one row whose refresh threw: a Cancel on the archive preview, else an error. */
function tallyFailed(tally: CloudFileRefreshTally, src: CloudFileRow, err: unknown): void {
  if (isArchiveCancel(err)) {
    // The user's choice, not a failure: the row keeps its last status.
    tally.cancelled.push(err.message);
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  src.lastStatus = 'error';
  src.lastError = msg;
  tally.errors.push(`${src.name}: ${msg}`);
}

export type CloudFileRowOutcome =
  | { kind: 'pending'; pending: PendingXlsxReconciliation; message: string }
  | { kind: 'error'; message: string }
  /** The user said Cancel on the archive preview: the row was not updated and keeps its status. */
  | { kind: 'cancelled'; cancelled: true; message: string }
  | { kind: 'ok'; message: string; updated: boolean };

/** What a finished single refresh means for the user (shared by Refresh and reconciliation). */
function describeRefresh(source: CloudFileRow, res: CloudFileRefreshResult): CloudFileRowOutcome {
  if (res.pending) {
    return {
      kind: 'pending',
      pending: res.pending,
      message: `"${source.name}" has rows that may be renamed. Match them below to keep review history.`,
    };
  }
  if (source.lastStatus === 'offline') {
    return { kind: 'error', message: 'You are offline. Try again when you are back online.' };
  }
  if (source.lastError) return { kind: 'error', message: source.lastError };
  return {
    kind: 'ok',
    updated: res.updated,
    message: res.updated
      ? `Refreshed "${source.name}" (${res.notesTouched} note change(s)).`
      : `"${source.name}" is already up to date.`,
  };
}

/** The panel's Refresh button for one row: refresh, save, and say what happened. */
export function refreshCloudFileRow<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  id: string,
  ctx: SourceRunContext,
  opts?: Pick<CloudFileRefreshOptions, 'renameMap' | 'renameDeckId'>,
): Promise<{ registry: SourcesRegistry; outcome: CloudFileRowOutcome } | null> {
  return refreshMatchingRow(p, (s) => s.id === id, ctx, opts);
}

/** Finds the row inside the registry lock, refreshes it, and saves. `null` when it is gone. */
function refreshMatchingRow<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  matches: (row: S) => boolean,
  ctx: SourceRunContext,
  opts?: Pick<CloudFileRefreshOptions, 'renameMap' | 'renameDeckId'>,
): Promise<{ registry: SourcesRegistry; outcome: CloudFileRowOutcome } | null> {
  return withSourcesLock(async () => {
    const registry = await loadSourcesRegistry(ctx.platform, ctx.getState());
    const target = p.rows(registry)?.find(matches);
    if (!target) return null;
    let outcome: CloudFileRowOutcome;
    try {
      const res = await refreshCloudFile(p, target, ctx, { force: true, ...opts });
      outcome = describeRefresh(target, res);
    } catch (err) {
      if (isArchiveCancel(err)) {
        // The user's choice, not a failure: the row keeps its last status.
        outcome = { kind: 'cancelled', cancelled: true, message: err.message };
      } else {
        target.lastStatus = 'error';
        target.lastError = err instanceof Error ? err.message : String(err);
        outcome = { kind: 'error', message: target.lastError };
      }
    }
    await saveSourcesRegistry(ctx.platform, registry);
    return { registry, outcome };
  });
}

/**
 * Applies a held pull with the user's matches. `applied` is false when nothing landed (offline,
 * no access, archived deck): the prompt should stay. `null` when the row is gone.
 */
export async function applyCloudFileReconciliation<
  S extends CloudFileRow,
  I extends CloudFileInfo,
  C,
  F extends { id: string; name: string },
>(
  p: CloudFileProvider<S, I, C, F>,
  rec: PendingXlsxReconciliation,
  renameMap: Record<string, string>,
  ctx: SourceRunContext,
): Promise<{ registry: SourcesRegistry; applied: boolean; message: string } | null> {
  const fileId = rec.folderId.slice(p.prefix.length);
  // The row is looked up inside the lock, with the registry the refresh saves.
  const res = await refreshMatchingRow(p, (s) => p.idOf(s) === fileId, ctx, {
    renameMap,
    renameDeckId: rec.deckId,
  });
  if (!res) return null;
  const { outcome } = res;
  // Another sheet of the workbook is still held: this one landed, and the next refresh asks again.
  if (outcome.kind === 'pending' && outcome.pending.deckId !== rec.deckId) {
    return { registry: res.registry, applied: true, message: outcome.message };
  }
  if (outcome.kind !== 'ok') {
    return { registry: res.registry, applied: false, message: outcome.message };
  }
  return {
    registry: res.registry,
    applied: true,
    message: outcome.updated
      ? `Applied the ${p.label} changes to "${rec.deckName}".`
      : `"${rec.deckName}" is already up to date.`,
  };
}
