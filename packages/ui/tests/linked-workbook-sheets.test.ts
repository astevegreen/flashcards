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
  type CollectionState,
  type EventFactory,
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
  loadSourcesRegistry,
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
  /** `legacyReader`: a reader that gives only the first sheet, as before this change. */
  const book = { sheets: initial, legacyReader: false, failWith: '' };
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
    getLocalFolderSources: async () => {
      const parseXlsxBytes = async () => book.sheets[0]?.rows ?? [];
      if (book.legacyReader) return { parseXlsxBytes };
      return {
        canParseXlsx: () => true,
        parseXlsxBytes,
        parseXlsxSheets: async () => {
          if (book.failWith) throw new Error(book.failWith);
          return structuredClone(book.sheets);
        },
      };
    },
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

/** Rates one card of a deck Good; returns the card's id. */
function recordReview(
  ctx: { emitEvents: (e: readonly KnownEvent[]) => void; getEventFactory: () => EventFactory },
  state: CollectionState,
  deckId: string,
): string {
  const [cardId] = state.cardIdsByDeck.get(deckId) ?? [];
  if (!cardId) throw new Error('no card');
  ctx.emitEvents([
    ctx.getEventFactory().create(
      'ReviewRecorded',
      {
        review_id: `r-${cardId}`,
        card_id: cardId,
        rating: 3,
        reviewed_at: 2500,
        tz_offset: 0,
        duration_ms: 1000,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: 90_000_000,
      },
      2500,
    ),
  ]);
  return cardId;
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

  it('a later sheet renamed in the same refresh as a new sheet: both become decks, the old one goes through the preview', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    const oldVerb = [...od.state.notes.values()].find((n) => n.fields['word'] === '가다');
    const ADJECTIVES: Sheet = {
      name: 'Adjectives',
      rows: [
        ['word', 'definition'],
        ['크다', 'to be big'],
      ],
    };
    // Excel has no sheet id: "Verbs" renamed to "Actions" reads as a removed sheet plus a new one.
    od.book.sheets = [NOUNS, { ...VERBS, name: 'Actions' }, ADJECTIVES];
    od.touch();
    const res = await refreshSingleOneDriveSource(source, od.ctx);
    expect(res.updated).toBe(true);
    expect(od.confirmed).toEqual([{ sourceName: 'words – Verbs', notesArchived: 1 }]);
    expect(od.decks().map((d) => d.tab)).toEqual(['Nouns', 'Verbs', 'Actions', 'Adjectives']);
    expect(od.liveNotes('words – Verbs')).toEqual([]);
    expect(od.liveNotes('words – Actions')).toEqual(['가다']);
    expect(od.liveNotes('words – Adjectives')).toEqual(['크다']);
    expect(od.liveNotes('words – Nouns')).toHaveLength(2);
    // The renamed sheet's row is a new note; the old one stays archived in the old deck.
    const newVerb = [...od.state.notes.values()].find(
      (n) => n.fields['word'] === '가다' && !n.archived,
    );
    expect(newVerb?.id).not.toBe(oldVerb?.id);
    expect(od.state.notes.get(oldVerb?.id ?? '')?.archived).toBe(true);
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
    od.book.legacyReader = true;
    const { source } = await link(od);
    expect(od.decks()).toEqual([{ name: 'words', tab: undefined, archived: false }]);
    expect(source.warnings?.map((w) => w.code)).toContain('first_sheet_only');
  });

  it('keeps a file linked before sheets became decks on its deck, review history and all', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    od.book.legacyReader = true;
    const { source } = await link(od);
    const mainId = source.deckId ?? '';
    expect(od.state.decks.get(mainId)?.source?.sheet_tab).toBeUndefined();
    const noteIds = [...od.state.notes.keys()].sort(compareCodeUnits);
    const cardId = recordReview(od.ctx, od.state, mainId);

    // This build reads every sheet.
    od.book.legacyReader = false;
    od.touch();
    od.emitted.length = 0;
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.emitted.filter((e) => e.type === 'NoteArchived')).toEqual([]);
    expect(od.confirmed).toEqual([]);
    // An existing deck keeps its name (the user may have chosen it); new sheets are named by sheet.
    expect(od.decks()).toEqual([
      { name: 'words', tab: 'Nouns', archived: false },
      { name: 'words – Verbs', tab: 'Verbs', archived: false },
    ]);
    expect(source.deckId).toBe(mainId);
    const nouns = [...od.state.notes.values()].filter((n) => n.deck_id === mainId);
    expect(nouns.map((n) => n.id).sort(compareCodeUnits)).toEqual(noteIds);
    expect(od.state.reviewsByCard.get(cardId)).toHaveLength(1);
    expect(od.liveNotes('words – Verbs')).toEqual(['가다']);
  });

  it('follows a renamed first sheet to the first sheet with no deck of its own', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    const mainId = source.deckId ?? '';
    const cardId = recordReview(od.ctx, od.state, mainId);
    od.book.sheets = [{ ...NOUNS, name: 'Things' }, VERBS];
    od.touch();
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.confirmed).toEqual([]);
    expect(od.decks()).toEqual([
      { name: 'words – Nouns', tab: 'Things', archived: false },
      { name: 'words – Verbs', tab: 'Verbs', archived: false },
    ]);
    expect(od.liveNotes('words – Nouns')).toHaveLength(2);
    expect(od.state.reviewsByCard.get(cardId)).toHaveLength(1);

    // A row rebuilt on another device still names the file, not the main deck's old sheet.
    const fresh = { ...od.ctx.platform, storage: memoryStorage() } as PlatformServices;
    const registry = await loadSourcesRegistry(fresh, od.state);
    expect(registry.oneDriveSources?.[0]).toMatchObject({ deckId: mainId, name: 'words' });
  });

  it("archives the first sheet's notes through the preview when every sheet left has a deck", async () => {
    const od = oneDrive([NOUNS, VERBS]);
    const { source } = await link(od);
    const mainId = source.deckId ?? '';
    od.book.sheets = [VERBS];
    od.touch();
    await refreshSingleOneDriveSource(source, od.ctx);
    expect(od.confirmed).toEqual([{ sourceName: 'words – Nouns', notesArchived: 2 }]);
    const live = [...od.state.notes.values()].filter((n) => n.deck_id === mainId && !n.archived);
    expect(live).toEqual([]);
    // The row keeps the file's main deck, and the Verbs deck its notes.
    expect(source.deckId).toBe(mainId);
    const verbs = [...od.state.decks.values()].find((d) => d.source?.sheet_tab === 'Verbs');
    expect([...od.state.notes.values()].filter((n) => n.deck_id === verbs?.id)).toHaveLength(1);
  });

  it('keeps a mapping chosen at link time while the first sheet is held and another lands', async () => {
    const od = oneDrive([NOUNS, VERBS]);
    await link(od);
    // Swapped columns change every first-sheet row, so that sheet is held; Verbs gains a row.
    const swapped = [
      { header: 'definition', target: 'field:word' },
      { header: 'word', target: 'field:meaning' },
    ];
    od.book.sheets = [NOUNS, { name: 'Verbs', rows: [...VERBS.rows, ['오다', 'to come']] }];
    od.touch();
    const relinked = await linkOneDriveFile(od.file(), od.ctx, { columnMap: swapped });
    expect(relinked.pending).toBeDefined();
    expect(od.liveNotes('words – Verbs')).toHaveLength(2);
    expect(relinked.source).toMatchObject({ columnMap: swapped, columnMapUnsaved: true });
  });

  it('says a workbook could not be parsed, not that the device cannot read Excel', async () => {
    const od = oneDrive([NOUNS]);
    od.book.failWith = 'Corrupt zip';
    await expect(link(od)).rejects.toThrow(/could not be read as an Excel file\. Corrupt zip/);
  });
});

describe('a registry row rebuilt from synced decks (another device, a reinstall)', () => {
  async function rebuilt(od: ReturnType<typeof oneDrive>) {
    const fresh = { ...od.ctx.platform, storage: memoryStorage() } as PlatformServices;
    const registry = await loadSourcesRegistry(fresh, od.state);
    const [row] = registry.oneDriveSources ?? [];
    if (!row) throw new Error('no row');
    return row;
  }

  for (const how of ['deleted', 'archived'] as const) {
    it(`takes the file's main deck even when it is ${how}`, async () => {
      const od = oneDrive([NOUNS, VERBS]);
      const { source } = await link(od);
      const mainId = source.deckId ?? '';
      const f = od.ctx.getEventFactory();
      od.ctx.emitEvents([
        how === 'deleted'
          ? f.create('DeckDeleted', { deck_id: mainId }, 3000)
          : f.create('DeckSettingsChanged', { deck_id: mainId, archived: true }, 3000),
      ]);
      const row = await rebuilt(od);
      expect(row).toMatchObject({ deckId: mainId, name: 'words' });

      const before = od.state.decks.size;
      od.book.sheets = [NOUNS, { name: 'Verbs', rows: [...VERBS.rows, ['오다', 'to come']] }];
      od.touch();
      await refreshSingleOneDriveSource(row, od.ctx);
      expect(od.state.decks.size).toBe(before);
      expect(od.state.decks.get(mainId)?.archived ?? 'gone').toBe(
        how === 'deleted' ? 'gone' : true,
      );
      expect(od.decks().map((d) => d.name)).not.toContainEqual(expect.stringMatching(/– .* – /));
      expect(od.liveNotes('words – Verbs')).toHaveLength(2);
    });
  }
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
    const book = { sheets, modified: 1000, legacyReader: false };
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
      platform: {
        getLocalFolderSources: async () =>
          book.legacyReader ? { ...adapter, parseXlsxSheets: undefined } : adapter,
      } as unknown as PlatformServices,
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

  it('keeps a file scanned before sheets became decks on its deck, review history and all', async () => {
    const f = folderSetup([NOUNS, VERBS]);
    f.book.legacyReader = true;
    await scanSingleLocalFolder(f.folder, f.ctx);
    const mainId = f.folder.files['words.xlsx']?.deckId ?? '';
    expect(f.decks()).toEqual([{ name: 'words', tab: undefined }]);
    const noteIds = [...f.state.notes.keys()].sort(compareCodeUnits);
    const cardId = recordReview(f.ctx, f.state, mainId);

    f.book.legacyReader = false;
    f.book.modified = 2000;
    let archived = 0;
    await scanSingleLocalFolder(f.folder, {
      ...f.ctx,
      confirmArchive: async () => {
        archived++;
        return true;
      },
    });
    expect(archived).toBe(0);
    expect(f.decks()).toEqual([
      { name: 'words', tab: 'Nouns' },
      { name: 'words – Verbs', tab: 'Verbs' },
    ]);
    const nouns = [...f.state.notes.values()].filter((n) => n.deck_id === mainId && !n.archived);
    expect(nouns.map((n) => n.id).sort(compareCodeUnits)).toEqual(noteIds);
    expect(f.state.reviewsByCard.get(cardId)).toHaveLength(1);
    expect(f.liveCount('Verbs')).toBe(1);
  });

  it('drops a sheet with no column names, with a warning, like a linked cloud file', async () => {
    const blank: Sheet = {
      name: 'Scratch',
      rows: [
        ['', ''],
        ['x', 'y'],
      ],
    };
    const f = folderSetup([NOUNS, blank]);
    await scanSingleLocalFolder(f.folder, f.ctx);
    expect(f.decks()).toEqual([{ name: 'words', tab: 'Nouns' }]);
    expect(f.folder.warnings).toContainEqual(
      expect.objectContaining({ code: 'sheet_no_headers', file: 'words.xlsx' }),
    );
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
