// W12 (UIB-03, UIB-16, UIB-07): one bad file in a linked folder no longer stops the others and
// the row names it; a Sheet pull whose deck is deleted while it waits stops; a Google failure
// reads in plain words, and a lost permission as "Permission needed".
import {
  applyEvents,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  encodeUtf8,
  type KnownEvent,
  SyncTransportError,
} from '@flash/core';
import type {
  GoogleSheetGrid,
  GoogleSourcesClient,
  LinkedGoogleSource,
  LocalFolderSourcesAdapter,
  PlatformServices,
  ScannedLocalFileDescriptor,
} from '@flash/platform';
import { describe, expect, it } from 'vitest';
import { googleSourceFailure } from '../src/sources/googleSourceErrors.ts';
import {
  linkAndScanLocalFolder,
  linkPickedGoogleFiles,
  refreshSingleGoogleSource,
  scanSingleLocalFolder,
  type SourceRunContext,
} from '../src/sources/sourceRunner.ts';
import { sheetDeckId } from '../src/sources/sourcesRegistry.ts';
import { sourceContext } from './helpers/source-context.ts';

/** A linked folder of `files` (path -> bytes); a path in `unreadable` fails to read. */
function folderContext(files: Map<string, Uint8Array>, unreadable: Set<string>) {
  const kindOf = (path: string): ScannedLocalFileDescriptor['kind'] => {
    if (path.endsWith('.flashpkg')) return 'flashpkg';
    return path.endsWith('.tsv') ? 'tsv' : 'csv';
  };
  const adapter = {
    isSupported: () => true,
    pickFolder: async () => ({ id: 'folder-w12', name: 'Decks' }),
    removeFolder: async () => {},
    ensurePermission: async () => true,
    listFolderFiles: async (): Promise<ScannedLocalFileDescriptor[]> =>
      [...files.keys()].map((relativePath) => ({
        relativePath,
        name: relativePath,
        kind: kindOf(relativePath),
        isInbox: false,
        size: files.get(relativePath)?.byteLength ?? 0,
        lastModified: 1000,
      })),
    readFileBytes: async (_fid: string, relPath: string) => {
      if (unreadable.has(relPath)) throw new Error('The disk could not be read.');
      const bytes = files.get(relPath);
      if (!bytes) throw new Error(`Unexpected file ${relPath}`);
      return bytes;
    },
    parseXlsxBytes: async () => [],
    readRelativeMedia: async () => null,
    // Card ID write-back lands in the file, as on disk.
    writeFileText: async (_fid: string, relPath: string, text: string) => {
      files.set(relPath, encodeUtf8(text));
    },
    moveInboxFileToImported: async () => true,
  } as unknown as LocalFolderSourcesAdapter;
  const state = createEmptyState();
  const factory = createEventFactory('dev-w', 0, createHlcState('dev-w', 1000));
  const ctx: SourceRunContext = {
    platform: {
      storage: { putMedia: async () => {}, getKv: async () => undefined, setKv: async () => {} },
      getLocalFolderSources: async () => adapter,
    } as unknown as PlatformServices,
    getState: () => state,
    getEventFactory: () => factory,
    emitEvents: (events) => applyEvents(state, events),
  };
  return { ctx, state };
}

function noteWords(state: ReturnType<typeof createEmptyState>): string[] {
  return [...state.notes.values()].map((n) => n.fields['word'] ?? '').sort(compareCodeUnits);
}

describe('a linked folder with one bad file (UIB-03)', () => {
  it('imports the other files and names each bad one', async () => {
    const files = new Map([
      ['good.csv', encodeUtf8('Word,Meaning\n나무,tree\n')],
      ['broken.csv', encodeUtf8('Word,Meaning\n물,water\n')],
      ['bad.flashpkg', encodeUtf8('not a zip archive')],
      ['later.csv', encodeUtf8('Word,Meaning\n불,fire\n')],
    ]);
    const unreadable = new Set(['broken.csv']);
    const { ctx, state } = folderContext(files, unreadable);
    const linked = await linkAndScanLocalFolder(ctx);
    const folder = linked.folder;
    if (!folder) throw new Error('no folder');

    // The files before and after the bad ones still import.
    expect(noteWords(state)).toEqual(['나무', '불']);
    expect(folder.lastStatus).toBe('error');
    expect(folder.lastError).toContain('"broken.csv"');
    expect(folder.lastError).toContain('The disk could not be read.');
    expect(folder.lastError).toContain('"bad.flashpkg"');
    const failed = folder.warnings?.filter((w) => w.code === 'file_failed') ?? [];
    expect(failed.map((w) => w.file ?? '').sort(compareCodeUnits)).toEqual([
      'bad.flashpkg',
      'broken.csv',
    ]);
    expect(linked.summary?.errors.join(' ')).toContain('"broken.csv"');
    // Not cached, so the next scan tries them again.
    expect(Object.keys(folder.files).sort(compareCodeUnits)).toEqual(['good.csv', 'later.csv']);

    unreadable.clear();
    files.delete('bad.flashpkg');
    const again = await scanSingleLocalFolder(folder, ctx);
    expect(again.error).toBeUndefined();
    expect(folder.lastStatus).toBe('synced');
    expect(folder.lastError).toBeUndefined();
    expect(noteWords(state)).toEqual(['나무', '물', '불']);
  });
});

const FILE = 'sheet-w12';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const PICKED = [{ id: FILE, name: 'Korean', mimeType: SHEET_MIME, url: '' }];

/** A one-tab Sheet held in memory; `rows` can change between pulls. */
function fakeSheet(rows: string[][]): GoogleSourcesClient {
  const grid = (): GoogleSheetGrid => ({
    spreadsheetId: FILE,
    title: 'Korean',
    sheetTitle: 'Nouns',
    sheetId: 0,
    tabs: [{ title: 'Nouns', sheetId: 0 }],
    values: rows.map((r) => [...r]),
    readOnly: true,
    embeddedImageRows: [],
  });
  return {
    getFileMetadata: async () => ({
      id: FILE,
      name: 'Korean',
      mimeType: SHEET_MIME,
      canEdit: false,
    }),
    readSheet: async () => grid(),
    writeSheetCells: async () => {},
    createSheetFromTemplate: async () => {
      throw new Error('unused');
    },
    exportDocAsMarkdown: async () => {
      throw new Error('unused');
    },
  };
}

describe('a Sheet pull whose deck is deleted while it waits (UIB-16)', () => {
  it('stops at the archive preview and writes nothing to the deleted deck', async () => {
    const rows = [
      ['Word', 'Meaning', 'Card ID'],
      ['나무', 'tree', 'c-1'],
      ['물', 'water', 'c-2'],
    ];
    const client = fakeSheet(rows);
    const { ctx, state, emitted } = sourceContext('dev-a', {
      getGoogleSourcesClient: async () => client,
    });
    await linkPickedGoogleFiles(PICKED, ctx);
    const deckId = sheetDeckId(FILE);
    expect(state.decks.has(deckId)).toBe(true);

    // A row linked before tabs became decks, linked again: its pull would archive "물", so it
    // goes through the archive preview, and the user deletes the deck meanwhile.
    rows.splice(2, 1);
    const row: LinkedGoogleSource = {
      id: `gsheet:${FILE}`,
      kind: 'google_sheets',
      fileId: FILE,
      name: 'Korean',
      uri: '',
    };
    let asked = 0;
    let afterDelete = 0;
    const deleting: SourceRunContext = {
      ...ctx,
      confirmArchive: async () => {
        asked += 1;
        const f = ctx.getEventFactory();
        ctx.emitEvents([f.create('DeckDeleted', { deck_id: deckId }, 5000)]);
        afterDelete = emitted.length;
        return true;
      },
    };
    const res = await refreshSingleGoogleSource(row, deleting, { force: true });

    expect(asked).toBe(1);
    expect(res.updated).toBe(false);
    const written: KnownEvent[] = emitted.slice(afterDelete);
    expect(written).toEqual([]);
    expect(state.decks.has(deckId)).toBe(false);
    expect(row.skipReason).toBe('deleted');
    expect(row.lastError).toMatch(/was deleted/);
  });
});

describe('Google Sheet and Doc failures in plain words (UIB-07)', () => {
  it('a 403 marks the row "Permission needed" with how to fix it', async () => {
    const denied: GoogleSourcesClient = {
      ...fakeSheet([]),
      readSheet: async () => {
        throw new SyncTransportError('PERMISSION_DENIED', 'raw permission text', 403);
      },
    };
    const { ctx } = sourceContext('dev-b', { getGoogleSourcesClient: async () => denied });
    const summary = await linkPickedGoogleFiles(PICKED, ctx);
    const row = summary.registry.googleSources[0];
    expect(row?.lastStatus).toBe('permission_required');
    expect(row?.lastError).toMatch(/^Permission needed: /);
    expect(row?.lastError).toMatch(/Reconnect Google, or link the file again/);
    expect(row?.lastError).not.toContain('raw permission text');
    expect(summary.errors).toEqual([`Korean: ${row?.lastError ?? ''}`]);
  });

  it('maps 401, rate limits, network and other replies without their raw text', () => {
    const named = (err: unknown) => googleSourceFailure(err, 'Korean');
    expect(named(new SyncTransportError('AUTH_REQUIRED', 'raw', 401)).status).toBe(
      'permission_required',
    );
    expect(named(new SyncTransportError('UNKNOWN', 'raw', 403)).status).toBe('permission_required');
    expect(named(new SyncTransportError('RATE_LIMITED', 'raw', 429)).message).toBe(
      'Google is busy right now. Try again in a few minutes.',
    );
    expect(named(new SyncTransportError('NETWORK', 'raw', 503)).message).toMatch(
      /^Could not reach Google/,
    );
    expect(named(new SyncTransportError('NOT_FOUND', 'raw', 404)).message).toMatch(
      /"Korean" was not found in Google Drive/,
    );
    const other = named(new SyncTransportError('UNKNOWN', '{"error":"raw"}', 400));
    expect(other).toEqual({
      status: 'error',
      message: 'Could not refresh "Korean" from Google (error 400). Try again later.',
    });
    expect(named(new SyntaxError('Unexpected token < in JSON')).message).not.toContain('token');
    // The app's own errors are already plain.
    expect(named(new Error('Free tier: 3 decks.')).message).toBe('Free tier: 3 decks.');
  });
});
