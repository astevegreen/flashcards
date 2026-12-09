// Linked Excel files: one deck per sheet (owner, 8 Dec 2026), and a still-linked source that
// leaves a deleted deck deleted until it is linked again (#260 fallout).
import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  encodeUtf8,
  type KnownEvent,
} from '@flash/core';
import type {
  LinkedLocalFolder,
  LocalFolderSourcesAdapter,
  PlatformServices,
  ScannedLocalFileDescriptor,
  Storage,
} from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
// Relative paths: the fake Graph lives with the platform-web tests (no workspace export).
import { GraphOneDriveFilePicker } from '../../platform-web/src/sources/onedrive-picker.ts';
import { FakeGraphServer } from '../../platform-web/tests/fakes/fake-graph.ts';
import {
  linkOneDriveFile,
  refreshAllSources,
  refreshSingleOneDriveSource,
  scanSingleLocalFolder,
} from '../src/sources/sourceRunner.ts';
import type { ArchivePreviewRequest } from '../src/sources/sourcesRegistry.ts';

type Sheet = { name: string; rows: string[][] };

function memoryStorage(): Storage {
  const kv = new Map<string, unknown>();
  return {
    getKv: async <T = unknown>(k: string) => kv.get(k) as T | undefined,
    setKv: async (k: string, v: unknown) => {
      kv.set(k, structuredClone(v));
    },
    deleteKv: async (k: string) => {
      kv.delete(k);
    },
  } as unknown as Storage;
}

const NOUNS: Sheet = {
  name: 'Nouns',
  rows: [
    ['word', 'definition'],
    ['나무', 'tree'],
    ['강', 'river'],
  ],
};
const VERBS: Sheet = {
  name: 'Verbs',
  rows: [
    ['word', 'definition'],
    ['가다', 'to go'],
  ],
};
const COLUMN_MAP = [
  { header: 'word', target: 'field:word' },
  { header: 'definition', target: 'field:meaning' },
];

/** A OneDrive workbook whose sheets the test changes; `touch()` gives it a new content tag. */
function oneDrive(initial: Sheet[]) {
  const graph = new FakeGraphServer();
  let version = 1;
  const touch = () => graph.drive.put('Decks/words.xlsx', encodeUtf8(`v${version++}`), version);
  touch();
  const book = { sheets: initial };
  const auth = {
    isConfigured: () => true,
    getValidAccessToken: async () => 'graph-token-1',
    hasScope: async () => true,
    signIn: async () => null,
  };
  const picker = new GraphOneDriveFilePicker({
    auth,
    fetchImpl: vi.fn(graph.fetch),
    sleep: async () => {},
  });
  const state = createEmptyState();
  const factory = createEventFactory('dev-od', 0, createHlcState('dev-od', 1000));
  const emitted: KnownEvent[] = [];
  const confirmed: ArchivePreviewRequest[] = [];
  const platform = {
    storage: memoryStorage(),
    oneDriveConfigured: true,
    getOneDrivePicker: async () => picker,
    getLocalFolderSources: async () => ({
      canParseXlsx: () => true,
      parseXlsxBytes: async () => book.sheets[0]?.rows ?? [],
      parseXlsxSheets: async () => structuredClone(book.sheets),
    }),
  } as unknown as PlatformServices;
  const ctx = {
    platform,
    getState: () => state,
    getEventFactory: () => factory,
    emitEvents: (events: readonly KnownEvent[]) => {
      emitted.push(...events);
      applyEvents(state, events);
    },
    confirmArchive: async (r: ArchivePreviewRequest) => {
      confirmed.push(r);
      return true;
    },
  };
  const file = () => {
    const found = graph.drive.files.get('Decks/words.xlsx');
    if (!found) throw new Error('missing file');
    return { id: found.id, name: 'words.xlsx' };
  };
  const decks = () =>
    [...state.decks.values()]
      .filter((d) => d.source?.kind === 'onedrive_file')
      .map((d) => ({ name: d.name, tab: d.source?.sheet_tab, archived: d.archived }));
  const liveNotes = (deckName: string) => {
    const deck = [...state.decks.values()].find((d) => d.name === deckName);
    return [...state.notes.values()]
      .filter((n) => n.deck_id === deck?.id && !n.archived)
      .map((n) => n.fields['word'] ?? '');
  };
  const deleteDeck = (deckId: string) =>
    ctx.emitEvents([factory.create('DeckDeleted', { deck_id: deckId }, 2000)]);
  return { book, touch, ctx, state, emitted, confirmed, file, decks, liveNotes, deleteDeck };
}

const link = (od: ReturnType<typeof oneDrive>) =>
  linkOneDriveFile(od.file(), od.ctx, {
    noteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    language: 'ko',
    columnMap: COLUMN_MAP,
  });

describe('linked Excel files: one deck per sheet', () => {
  it('links each sheet as its own deck, the later sheets reusing the mapping', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    expect(od.decks()).toEqual([
      { name: 'words – Nouns', tab: 'Nouns', archived: false },
      { name: 'words – Verbs', tab: 'Verbs', archived: false },
    ]);
    expect(od.liveNotes('words – Nouns').sort(compareCodeUnits)).toEqual(['강', '나무']);
    expect(od.liveNotes('words – Verbs')).toEqual(['가다']);
    // The row stays the first sheet's deck; every deck keeps its own mapping.
    const main = od.state.decks.get(source.deckId ?? '');
    expect(main?.source?.sheet_tab).toBe('Nouns');
    for (const deck of od.state.decks.values()) {
      expect(deck.source?.column_map).toEqual(COLUMN_MAP);
    }
  });

  it('makes a deck of a sheet added later, on the next refresh', async () => {
    const od = oneDrive([NOUNS]);
    const { source } = await link(od);
    // One sheet: the deck keeps the file's name.
    expect(od.decks()).toEqual([{ name: 'words', tab: 'Nouns', archived: false }]);
    od.book.sheets = [NOUNS, VERBS];
    od.touch();
    const res = await refreshSingleOneDriveSource(source, od.ctx);
    expect(res.updated).toBe(true);
    expect(od.decks().map((d) => d.tab)).toEqual(['Nouns', 'Verbs']);
    expect(od.liveNotes('words – Verbs')).toEqual(['가다']);
  });

  it("archives a removed sheet's notes through the archive preview, and keeps the deck", async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    od.book.sheets = [NOUNS];
    od.touch();
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.confirmed).toEqual([{ sourceName: 'words – Verbs', notesArchived: 1 }]);
    expect(od.liveNotes('words – Verbs')).toEqual([]);
    expect(od.decks().map((d) => d.tab)).toEqual(['Nouns', 'Verbs']);
    expect(od.liveNotes('words – Nouns')).toHaveLength(2);
  });

  it('holds a removed sheet when no one can be asked, and asks again next time', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    od.book.sheets = [NOUNS];
    od.touch();
    const background = { ...od.ctx } as Partial<typeof od.ctx>;
    delete background.confirmArchive;
    const res = await refreshSingleOneDriveSource(source, background as typeof od.ctx);
    expect(res.warnings.map((w) => w.code)).toContain('archive_held');
    expect(res.warnings.find((w) => w.code === 'archive_held')?.message).toMatch(
      /^Its sheet was deleted\. Not updated/,
    );
    expect(od.liveNotes('words – Verbs')).toEqual(['가다']);
    // The content tag stayed old, so the next refresh asks again.
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.liveNotes('words – Verbs')).toEqual([]);
  });

  it('holds a likely rename on one sheet while the other sheets update, and applies the answer to that sheet', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    const verbs = [...od.state.decks.values()].find((d) => d.source?.sheet_tab === 'Verbs');
    const old = [...od.state.notes.values()].find((n) => n.fields['word'] === '가다');
    od.book.sheets = [
      { name: 'Nouns', rows: [...NOUNS.rows, ['산', 'mountain']] },
      {
        name: 'Verbs',
        rows: [
          ['word', 'definition'],
          ['가자', 'to go'],
        ],
      },
    ];
    od.touch();
    const tagBefore = source.contentTag;
    const held = await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.liveNotes('words – Nouns')).toHaveLength(3);
    expect(held.pending?.deckId).toBe(verbs?.id);
    expect(source.contentTag).toBe(tagBefore);
    expect(od.liveNotes('words – Verbs')).toEqual(['가다']);

    const added = held.pending?.addedRows[0];
    const applied = await refreshSingleOneDriveSource(source, od.ctx, {
      force: true,
      renameMap: { [old?.id ?? '']: added?.sortKey ?? '' },
      renameDeckId: verbs?.id ?? '',
    });
    expect(applied.pending).toBeUndefined();
    expect(od.state.notes.get(old?.id ?? '')?.fields['word']).toBe('가자');
    expect(source.contentTag).not.toBe(tagBefore);
  });

  it('keeps a reader that gives only the first sheet on one deck, and says so', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const platform = od.ctx.platform as unknown as Record<string, unknown>;
    platform['getLocalFolderSources'] = async () => ({
      parseXlsxBytes: async () => NOUNS.rows,
    });
    const { source } = await link(od);
    expect(od.decks()).toEqual([{ name: 'words', tab: undefined, archived: false }]);
    expect(source.warnings?.map((w) => w.code)).toContain('first_sheet_only');
  });
});

describe('a linked source leaves a deleted deck deleted', () => {
  it('a refresh skips a OneDrive file whose deck was deleted, and a relink brings it back', async () => {
    const od = oneDrive([NOUNS]);
    const { source } = await link(od);
    const deckId = source.deckId ?? '';
    od.ctx.emitEvents([
      od.ctx
        .getEventFactory()
        .create('DeckSettingsChanged', { deck_id: deckId, settings: { new_cards_per_day: 7 } }),
    ]);
    od.deleteDeck(deckId);
    expect(od.state.decks.has(deckId)).toBe(false);

    od.touch();
    od.emitted.length = 0;
    const res = await refreshSingleOneDriveSource(source, od.ctx, { force: true });
    expect(res.updated).toBe(false);
    expect(od.emitted).toEqual([]);
    expect(source.skipReason).toBe('deleted');
    expect(source.lastError).toMatch(/was deleted\. Link this source again/);
    const all = await refreshAllSources(od.ctx);
    expect(od.state.decks.has(deckId)).toBe(false);
    expect(all.errors).toEqual([]);

    await link(od);
    const back = od.state.decks.get(deckId);
    expect(back?.archived).toBe(false);
    expect(back?.settings.new_cards_per_day).toBe(7);
    expect(od.liveNotes('words')).toHaveLength(2);
  });

  it("a deleted sheet's deck stays deleted while the file's other decks refresh", async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    const verbs = [...od.state.decks.values()].find((d) => d.source?.sheet_tab === 'Verbs');
    od.deleteDeck(verbs?.id ?? '');
    od.book.sheets = [
      { name: 'Nouns', rows: [...NOUNS.rows, ['산', 'mountain']] },
      { name: 'Verbs', rows: [...VERBS.rows, ['오다', 'to come']] },
    ];
    od.touch();
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.liveNotes('words – Nouns')).toHaveLength(3);
    expect(od.state.decks.has(verbs?.id ?? '')).toBe(false);
    expect(source.warnings?.find((w) => w.code === 'deck_deleted')?.message).toMatch(/Verbs/);
  });
});

describe('linked folder workbooks', () => {
  function folderSetup(sheets: Sheet[]) {
    const state = createEmptyState();
    const factory = createEventFactory('dev-pc', 0, createHlcState('dev-pc', 1000));
    const book = { sheets, modified: 1000 };
    const xlsx = (): ScannedLocalFileDescriptor => ({
      relativePath: 'words.xlsx',
      name: 'words.xlsx',
      kind: 'xlsx',
      isInbox: false,
      size: 30,
      lastModified: book.modified,
    });
    const adapter = {
      ensurePermission: async () => true,
      canParseXlsx: () => true,
      listFolderFiles: async () => [xlsx()],
      readFileBytes: async () => encodeUtf8(`v${book.modified}`),
      readRelativeMedia: async () => null,
      writeFileText: async () => {},
      parseXlsxBytes: async () => book.sheets[0]?.rows ?? [],
      parseXlsxSheets: async () => structuredClone(book.sheets),
    } as unknown as LocalFolderSourcesAdapter;
    const ctx = {
      platform: { getLocalFolderSources: async () => adapter } as unknown as PlatformServices,
      getState: () => state,
      getEventFactory: () => factory,
      emitEvents: (events: readonly KnownEvent[]) => applyEvents(state, events),
      confirmArchive: async () => true,
    };
    const folder: LinkedLocalFolder = {
      id: 'folder-1',
      name: 'Cards',
      addedAt: 1000,
      writeCardIds: true,
      files: {},
      inboxImported: {},
    };
    const decks = () =>
      [...state.decks.values()].map((d) => ({ name: d.name, tab: d.source?.sheet_tab }));
    const liveCount = (tab: string) => {
      const deck = [...state.decks.values()].find((d) => d.source?.sheet_tab === tab);
      return [...state.notes.values()].filter((n) => n.deck_id === deck?.id && !n.archived).length;
    };
    return { state, factory, book, ctx, folder, decks, liveCount };
  }

  it('scans each sheet into its own deck, adds new sheets and archives removed ones', async () => {
    const f = folderSetup([NOUNS, VERBS]);
    await scanSingleLocalFolder(f.folder, f.ctx);
    expect(f.decks()).toEqual([
      { name: 'words – Nouns', tab: 'Nouns' },
      { name: 'words – Verbs', tab: 'Verbs' },
    ]);
    expect(f.liveCount('Nouns')).toBe(2);
    expect(Object.keys(f.folder.files)).toEqual(['words.xlsx']);

    f.book.sheets = [
      NOUNS,
      {
        name: 'Adjectives',
        rows: [
          ['word', 'definition'],
          ['큰', 'big'],
        ],
      },
    ];
    f.book.modified = 2000;
    await scanSingleLocalFolder(f.folder, f.ctx);
    expect(f.decks().map((d) => d.tab)).toEqual(['Nouns', 'Verbs', 'Adjectives']);
    expect(f.liveCount('Adjectives')).toBe(1);
    expect(f.liveCount('Verbs')).toBe(0);
  });

  it('skips a deleted deck on a scan, and linking the folder again brings it back', async () => {
    const f = folderSetup([NOUNS]);
    await scanSingleLocalFolder(f.folder, f.ctx);
    const deckId = f.folder.files['words.xlsx']?.deckId ?? '';
    applyEvents(f.state, [f.factory.create('DeckDeleted', { deck_id: deckId }, 2000)]);

    f.book.modified = 3000;
    await scanSingleLocalFolder(f.folder, f.ctx);
    expect(f.state.decks.has(deckId)).toBe(false);
    expect(f.folder.warnings?.map((w) => w.code)).toEqual(['deck_deleted']);

    await scanSingleLocalFolder(f.folder, f.ctx, { relink: true });
    expect(f.state.decks.get(deckId)?.name).toBe('words');
    expect(f.liveCount('Nouns')).toBe(2);
  });
});
