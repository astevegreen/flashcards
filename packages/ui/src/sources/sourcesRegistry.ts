import {
  BUILTIN_NOTE_TYPE_IDS,
  FLASH_NAMESPACE_UUID,
  uuidv5,
  type CollectionState,
  type Deck,
  type EventFactory,
  type KnownEvent,
  type NoteType,
  type SourceKind,
  type SourceRef,
} from '@flash/core';
import type { EntitlementState } from '@flash/core/license';
import type {
  LinkedGoogleSource,
  PendingXlsxReconciliation,
  PlatformServices,
  SourcesRegistry,
} from '@flash/platform';

/**
 * The device-local registry of linked sources, the lock around it, and the helpers every runner
 * shares (sourceRunner, cloudFileSource, googleDriveFileSource). A leaf module: it imports no
 * runner, so the runners never import each other in a circle.
 */

export const LINKED_SOURCES_KV_KEY = 'linked_sources_v1';

/**
 * Each linked-file kind's prefix: a file's main deck (its first sheet) is
 * `uuidv5(prefix + fileId)`, and a held rename review's `folderId` is `prefix + fileId`.
 */
export const LINKED_FILE_PREFIX = {
  onedrive_file: 'onedrive:',
  dropbox_file: 'dropbox:',
  google_drive_file: 'gdrive:',
} as const;

/**
 * The deck a linked file's row is rebuilt from on a device without one: the file's main deck, in
 * study, archived or deleted. A workbook has one deck per sheet, and another sheet's deck would
 * give the row the wrong deck, so the next refresh would make the main sheet a new deck.
 */
function linkedFileMainDeck(
  state: CollectionState,
  deck: Deck,
  kind: keyof typeof LINKED_FILE_PREFIX,
  externalId: string,
): Deck {
  const id = uuidv5(FLASH_NAMESPACE_UUID, `${LINKED_FILE_PREFIX[kind]}${externalId}`);
  return state.decks.get(id) ?? state.deletedDecks.get(id) ?? deck;
}

/** A OneDrive or Dropbox row's fields from the file's main deck. */
function syncedFileRowFields(state: CollectionState, main: Deck) {
  return {
    name: linkedFileRowName(state, main),
    deckId: main.id,
    noteTypeId: main.note_type_id,
    language: main.language,
    ...(main.source?.last_synced_at !== undefined
      ? { lastSyncedAt: main.source.last_synced_at }
      : {}),
    lastStatus: 'idle' as const,
  };
}

/**
 * The file's name, from a deck named after its sheet: "words – Nouns" (sheet "Nouns") -> "words".
 * A deck keeps its name when its sheet is renamed, so every deck of the file is tried, the main
 * one first; with none named that way, the main deck's name.
 */
function linkedFileRowName(state: CollectionState, main: Deck): string {
  const src = main.source;
  const decks = [main];
  for (const d of state.decks.values()) {
    if (d.source?.kind === src?.kind && d.source?.external_id === src?.external_id) decks.push(d);
  }
  for (const d of decks) {
    const suffix = ` – ${d.source?.sheet_tab}`;
    if (d.source?.sheet_tab !== undefined && d.name.endsWith(suffix)) {
      return d.name.slice(0, -suffix.length);
    }
  }
  return main.name;
}

/**
 * A linked Sheet's deck id: its main tab's deck has the id every Sheet deck had before tabs became
 * decks; each other tab's comes from the tab's numeric id, so renaming the tab keeps its deck, and
 * every device derives the same one.
 */
export function sheetDeckId(fileId: string, sheetId?: number): string {
  const key = sheetId === undefined ? `gsheet:${fileId}` : `gsheet:${fileId}#gid=${sheetId}`;
  return uuidv5(FLASH_NAMESPACE_UUID, key);
}

/**
 * One queue for every load → mutate → save of the device-local sources registry and for every
 * refresh (D8). Without it, the launch `refreshAllSources` (which can run for minutes) saved its
 * stale copy over a folder or catalog the user linked meanwhile, and a manual refresh of the same
 * Sheet ran alongside it and emitted duplicate events.
 *
 * Not reentrant: a task must never call another locked function, or it waits on itself.
 */
let lockTail: Promise<unknown> = Promise.resolve();

export function withSourcesLock<T>(task: () => Promise<T>): Promise<T> {
  const run = lockTail.then(task, task);
  lockTail = run.catch(() => undefined);
  return run;
}

export interface SourceRunContext {
  platform: PlatformServices;
  getState: () => CollectionState;
  getEventFactory: () => EventFactory;
  emitEvents: (events: readonly KnownEvent[]) => void;
  /**
   * Free tier: checked whenever a run would add decks (folder files, Inbox and folder packages,
   * package refreshes); a run that would pass the limit skips that file or package (C14).
   */
  entitlement?: EntitlementState;
  /**
   * Asks the user before a package re-import archives notes (C9). Resolves `true` to go ahead.
   * Absent (the launch check, a background run), such an update is held and nothing is written.
   */
  confirmArchive?: (request: ArchivePreviewRequest) => Promise<boolean>;
}

/** A package re-import that would archive notes no longer in the package (C9). */
export interface ArchivePreviewRequest {
  /** The package's title (its manifest `name`): what the user knows the deck by. */
  sourceName: string;
  notesArchived: number;
  /** The file it came from (a folder or Drive `.flashpkg`), when that differs from the title. */
  fileName?: string;
}

/** A package import's request: titled by its manifest name, else by the file it came from. */
export function archivePreviewRequest(
  packageName: string,
  notesArchived: number,
  fileName?: string,
): ArchivePreviewRequest {
  const sourceName = packageName.trim() || fileName || 'this package';
  return {
    sourceName,
    notesArchived,
    ...(fileName && fileName !== sourceName ? { fileName } : {}),
  };
}

function notesPhrase(count: number): string {
  return count === 1 ? '1 note' : `${count} notes`;
}

/**
 * `undefined` when a package import may write: it archives nothing, or the user said Continue.
 * Otherwise why it was not applied; the caller then writes nothing (no events, no media).
 * The count is the import's own `notesArchived`, so what the user sees is what gets archived.
 */
export async function archiveHoldReason(
  ctx: SourceRunContext,
  request: ArchivePreviewRequest,
): Promise<string | undefined> {
  return (await archiveHold(ctx, request))?.message;
}

/**
 * Thrown when a package import is held (no one to ask) or the user said Cancel. `cancelled` tells
 * them apart: a Cancel is the user's choice, not a failure, so a link doesn't mark its row failed.
 */
export class ArchiveHoldError extends Error {
  constructor(
    message: string,
    readonly cancelled: boolean,
  ) {
    super(message);
    this.name = 'ArchiveHoldError';
  }
}

/**
 * True when the user said Cancel on the archive preview. A manual refresh then leaves the row's
 * last status alone and says "Not updated" in the status line; a background hold is still an error.
 */
export function isArchiveCancel(err: unknown): err is ArchiveHoldError {
  return err instanceof ArchiveHoldError && err.cancelled;
}

/** `archiveHoldReason` for callers that stop by throwing (Drive files, subscriptions). */
export async function throwIfArchiveHeld(
  ctx: SourceRunContext,
  request: ArchivePreviewRequest,
): Promise<void> {
  const held = await archiveHold(ctx, request);
  if (held) throw new ArchiveHoldError(held.message, held.cancelled);
}

async function archiveHold(
  ctx: SourceRunContext,
  request: ArchivePreviewRequest,
): Promise<{ message: string; cancelled: boolean } | undefined> {
  const { sourceName, notesArchived } = request;
  if (notesArchived <= 0) return undefined;
  const notes = notesPhrase(notesArchived);
  if (!ctx.confirmArchive) {
    return {
      message: `Not updated: this version of "${sourceName}" would archive ${notes} and ${notesArchived === 1 ? 'its' : 'their'} review progress. Refresh it in Sources to review.`,
      cancelled: false,
    };
  }
  if (await ctx.confirmArchive(request)) return undefined;
  return {
    message: `Not updated: you cancelled the update of "${sourceName}", which would archive ${notes}.`,
    cancelled: true,
  };
}

export interface SourceRefreshSummary {
  registry: SourcesRegistry;
  updatedSources: number;
  importedNotes: number;
  importedPages: number;
  inboxImported: number;
  warningsCount: number;
  pendingReconciliations: PendingXlsxReconciliation[];
  errors: string[];
  /**
   * Linked sources left alone on purpose, as `name: why` (an archived deck, an `.xlsx` this
   * device can't read). Not errors: nothing failed, but the user should know.
   */
  skipped: string[];
  /**
   * Updates the user cancelled on the archive preview, as their "Not updated: ..." lines. Not
   * errors: the rows keep their last status.
   */
  cancelled: string[];
}

/**
 * Loads the device-local source registry and merges any synced `google_sheets`, `google_docs`,
 * or `package_url` decks/pages from `CollectionState` so sources linked on Device A also surface on Device B.
 */
export async function loadSourcesRegistry(
  platform: PlatformServices,
  state?: CollectionState,
): Promise<SourcesRegistry> {
  const saved = await platform.storage.getKv<SourcesRegistry>(LINKED_SOURCES_KV_KEY);
  const registry: SourcesRegistry = {
    googleSources: saved?.googleSources
      ? saved.googleSources.map((s) => ({
          ...s,
          ...(s.localizedImages ? { localizedImages: { ...s.localizedImages } } : {}),
          ...(s.localizedAudio ? { localizedAudio: { ...s.localizedAudio } } : {}),
        }))
      : [],
    ...(saved?.unlinkedOneDriveIds?.length
      ? { unlinkedOneDriveIds: [...saved.unlinkedOneDriveIds] }
      : {}),
    oneDriveSources: saved?.oneDriveSources
      ? saved.oneDriveSources.map((o) => ({
          ...o,
          ...(o.columnMap ? { columnMap: [...o.columnMap] } : {}),
        }))
      : [],
    ...(saved?.googleDriveFiles
      ? {
          googleDriveFiles: saved.googleDriveFiles.map((g) => ({
            ...g,
            ...(g.columnMap ? { columnMap: [...g.columnMap] } : {}),
          })),
        }
      : {}),
    dropboxSources: saved?.dropboxSources
      ? saved.dropboxSources.map((d) => ({
          ...d,
          ...(d.columnMap ? { columnMap: [...d.columnMap] } : {}),
        }))
      : [],
    localFolders: saved?.localFolders
      ? saved.localFolders.map((f) => ({
          ...f,
          files: { ...f.files },
          inboxImported: { ...f.inboxImported },
        }))
      : [],
    packageSubscriptions: saved?.packageSubscriptions
      ? saved.packageSubscriptions.map((p) => ({ ...p }))
      : [],
    catalogs: saved?.catalogs
      ? saved.catalogs.map((c) => ({ ...c, packages: [...c.packages] }))
      : [],
  };

  if (state) {
    dropSourcesUnlinkedElsewhere(registry, state);
    adoptAllTabsLinkedElsewhere(registry, state);
    // Merge synced Google Sheet & package_url decks not yet in local registry
    const knownGoogleIds = new Set(registry.googleSources.map((s) => s.fileId));
    const knownPkgUrls = new Set(registry.packageSubscriptions.map((p) => p.url));
    // Files unlinked on this device by a PR #19 build (before SourceUnlinked) stay unlinked even
    // though their decks still say so.
    const knownOneDriveIds = new Set([
      ...(registry.oneDriveSources ?? []).map((o) => o.itemId),
      ...(registry.unlinkedOneDriveIds ?? []),
    ]);
    const knownDropboxIds = new Set((registry.dropboxSources ?? []).map((d) => d.fileId));
    const knownDriveFileIds = new Set((registry.googleDriveFiles ?? []).map((g) => g.fileId));

    for (const deck of state.decks.values()) {
      if (deck.archived || !deck.source) continue;
      if (deck.source.kind === 'google_sheets' && deck.source.external_id) {
        if (!knownGoogleIds.has(deck.source.external_id)) {
          knownGoogleIds.add(deck.source.external_id);
          registry.googleSources.push(syncedSheetRow(state, deck, deck.source.external_id));
        }
      } else if (deck.source.kind === 'onedrive_file' && deck.source.external_id) {
        const itemId = deck.source.external_id;
        if (!knownOneDriveIds.has(itemId)) {
          knownOneDriveIds.add(itemId);
          const main = linkedFileMainDeck(state, deck, 'onedrive_file', itemId);
          registry.oneDriveSources ??= [];
          registry.oneDriveSources.push({
            id: `onedrive:${itemId}`,
            itemId,
            ...syncedFileRowFields(state, main),
            ...(main.source?.uri !== undefined ? { uri: main.source.uri } : {}),
          });
        }
      } else if (deck.source.kind === 'google_drive_file' && deck.source.external_id) {
        const fileId = deck.source.external_id;
        const main = linkedFileMainDeck(state, deck, 'google_drive_file', fileId);
        mergeSyncedGoogleDriveFile(state, registry, knownDriveFileIds, main, {
          ...(main.source ?? deck.source),
          external_id: fileId,
        });
      } else if (deck.source.kind === 'dropbox_file' && deck.source.external_id) {
        const fileId = deck.source.external_id;
        if (!knownDropboxIds.has(fileId)) {
          knownDropboxIds.add(fileId);
          const main = linkedFileMainDeck(state, deck, 'dropbox_file', fileId);
          registry.dropboxSources ??= [];
          registry.dropboxSources.push({
            id: `dropbox:${fileId}`,
            fileId,
            ...syncedFileRowFields(state, main),
            ...(main.source?.uri !== undefined ? { pathDisplay: main.source.uri } : {}),
          });
        }
      } else if (deck.source.kind === 'package_url' && deck.source.uri) {
        if (!knownPkgUrls.has(deck.source.uri)) {
          knownPkgUrls.add(deck.source.uri);
          registry.packageSubscriptions.push({
            id: `pkgurl:${uuidv5(FLASH_NAMESPACE_UUID, deck.source.uri)}`,
            url: deck.source.uri,
            title: deck.name,
            ...(deck.source.package_id !== undefined ? { packageId: deck.source.package_id } : {}),
            ...(deck.source.package_version !== undefined
              ? { version: deck.source.package_version }
              : {}),
            ...(deck.source.last_synced_at !== undefined
              ? { lastSyncedAt: deck.source.last_synced_at }
              : {}),
            lastStatus: 'idle',
          });
        }
      }
    }

    for (const page of state.pages.values()) {
      if (page.source?.kind === 'google_docs' && page.source.external_id) {
        if (!knownGoogleIds.has(page.source.external_id)) {
          knownGoogleIds.add(page.source.external_id);
          registry.googleSources.push({
            id: `gdoc:${page.source.external_id}`,
            kind: 'google_docs',
            fileId: page.source.external_id,
            name: page.title,
            uri:
              page.source.uri ??
              `https://docs.google.com/document/d/${page.source.external_id}/edit`,
            pageId: page.id,
            ...(page.source.last_synced_at !== undefined
              ? { lastSyncedAt: page.source.last_synced_at }
              : {}),
            lastStatus: 'idle',
          });
        }
      }
    }
  }

  return registry;
}

export function carriesSource(
  source: SourceRef | undefined,
  kind: SourceKind,
  externalId: string,
): boolean {
  return source?.kind === kind && source.external_id === externalId;
}

/**
 * Drops saved rows whose deck or page no longer carries their source: it was unlinked
 * (`SourceUnlinked`), maybe on another device. Without this, the saved row would keep refreshing
 * and its next `SourceLinked` would link the deck again. A deck unlinked and then deleted counts
 * too: its row goes, so this device's next refresh can't bring the deck back. Rows whose deck or
 * page this device hasn't seen yet are kept.
 */
function dropSourcesUnlinkedElsewhere(registry: SourcesRegistry, state: CollectionState): void {
  registry.googleSources = registry.googleSources.filter((s) => {
    if (s.kind === 'google_docs') {
      const page = s.pageId ? state.pages.get(s.pageId) : undefined;
      return !page || carriesSource(page.source, 'google_docs', s.fileId);
    }
    return stillCarries(state, s.deckId, 'google_sheets', s.fileId);
  });
  if (registry.oneDriveSources) {
    registry.oneDriveSources = registry.oneDriveSources.filter((s) =>
      stillCarries(state, s.deckId, 'onedrive_file', s.itemId),
    );
  }
  if (registry.dropboxSources) {
    registry.dropboxSources = registry.dropboxSources.filter((s) =>
      stillCarries(state, s.deckId, 'dropbox_file', s.fileId),
    );
  }
  if (registry.googleDriveFiles) {
    registry.googleDriveFiles = registry.googleDriveFiles.filter((s) =>
      stillCarries(state, s.deckId, 'google_drive_file', s.fileId),
    );
  }
}

/** The Sheet's main deck, when it still carries the Sheet. */
function mainSheetDeck(state: CollectionState, fileId: string): Deck | undefined {
  const deck = state.decks.get(sheetDeckId(fileId));
  return deck && carriesSource(deck.source, 'google_sheets', fileId) ? deck : undefined;
}

/**
 * A Sheet linked on another device: one row for the whole Sheet, built from its main deck (a Sheet
 * with every tab as a deck has several decks; the main one keeps the Sheet's own deck id).
 */
function syncedSheetRow(state: CollectionState, seen: Deck, fileId: string): LinkedGoogleSource {
  const deck = mainSheetDeck(state, fileId) ?? seen;
  const src = deck.source ?? seen.source;
  const allTabs = src?.all_tabs === true || seen.source?.all_tabs === true;
  const isMain = deck.id === sheetDeckId(fileId);
  return {
    id: `gsheet:${fileId}`,
    kind: 'google_sheets',
    fileId,
    name: deck.name,
    uri: src?.uri ?? `https://docs.google.com/spreadsheets/d/${fileId}/edit`,
    deckId: allTabs ? sheetDeckId(fileId) : deck.id,
    noteTypeId: deck.note_type_id,
    language: deck.language,
    ...(allTabs ? { allTabs: true as const } : {}),
    ...(isMain && src?.sheet_id !== undefined ? { sheetId: src.sheet_id } : {}),
    ...(isMain && src?.sheet_tab !== undefined ? { sheetTab: src.sheet_tab } : {}),
    ...(src?.read_only !== undefined ? { readOnly: src.read_only } : {}),
    ...(src?.last_synced_at !== undefined ? { lastSyncedAt: src.last_synced_at } : {}),
    lastStatus: 'idle',
  };
}

/**
 * A row saved here before another device read the Sheet's other tabs (its main deck says
 * `all_tabs`): this device reads every tab too, so both keep the same decks.
 */
function adoptAllTabsLinkedElsewhere(registry: SourcesRegistry, state: CollectionState): void {
  for (const row of registry.googleSources) {
    if (row.kind !== 'google_sheets' || row.allTabs) continue;
    const src = mainSheetDeck(state, row.fileId)?.source;
    if (!src?.all_tabs) continue;
    row.allTabs = true;
    if (src.sheet_id !== undefined) row.sheetId = src.sheet_id;
  }
}

function stillCarries(
  state: CollectionState,
  deckId: string | undefined,
  kind: SourceKind,
  externalId: string,
): boolean {
  // A deleted deck still holds its source, or none when it was unlinked before (or after) the
  // delete, in any order the two devices' events arrive.
  const deck = deckId ? (state.decks.get(deckId) ?? state.deletedDecks.get(deckId)) : undefined;
  return !deck || carriesSource(deck.source, kind, externalId);
}

/** Adds Drive files linked on another device (their decks synced here) to this registry. */
function mergeSyncedGoogleDriveFile(
  state: CollectionState,
  registry: SourcesRegistry,
  known: Set<string>,
  deck: Deck,
  src: SourceRef & { external_id: string },
): void {
  if (known.has(src.external_id)) return;
  known.add(src.external_id);
  const isPackage = src.package_id !== undefined;
  registry.googleDriveFiles ??= [];
  registry.googleDriveFiles.push({
    id: `gdrive:${src.external_id}`,
    fileId: src.external_id,
    name: linkedFileRowName(state, deck),
    format: isPackage ? 'flashpkg' : 'table',
    ...(src.uri !== undefined ? { uri: src.uri } : {}),
    deckId: deck.id,
    ...(isPackage ? {} : { noteTypeId: deck.note_type_id, language: deck.language }),
    ...(src.package_id !== undefined ? { packageId: src.package_id } : {}),
    ...(src.package_version !== undefined ? { version: src.package_version } : {}),
    ...(src.last_synced_at !== undefined ? { lastSyncedAt: src.last_synced_at } : {}),
    lastStatus: 'idle',
  });
}

export async function saveSourcesRegistry(
  platform: PlatformServices,
  registry: SourcesRegistry,
): Promise<void> {
  await platform.storage.setKv(LINKED_SOURCES_KV_KEY, registry);
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean'
    ? true
    : navigator.onLine;
}

export function resolveNoteType(state: CollectionState, noteTypeId?: string): NoteType {
  if (noteTypeId) {
    const found = state.noteTypes.get(noteTypeId);
    if (found) return found;
  }
  const fallback =
    state.noteTypes.get(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO) ?? [...state.noteTypes.values()][0];
  if (!fallback) {
    throw new Error('No note types available in collection state.');
  }
  return fallback;
}
