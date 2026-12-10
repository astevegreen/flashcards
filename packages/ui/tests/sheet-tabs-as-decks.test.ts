// Owner, 5 Dec 2026: every tab of a linked Google Sheet becomes its own deck. The first tab with
// cards keeps the deck id every Sheet deck had before; each other tab's deck id comes from the
// tab's numeric id, so a renamed tab keeps its deck. A tab added later gets a deck on refresh; a
// deleted tab's notes are archived only through the archive preview (C9). Sheets linked before
// keep reading their one tab.
import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  createEmptyState,
  FLASH_NAMESPACE_UUID,
  type SourceColumnMapping,
  uuidv5,
} from '@flash/core';
import type { GoogleSheetGrid, GoogleSourcesClient, LinkedGoogleSource } from '@flash/platform';
import { describe, expect, it } from 'vitest';
import {
  linkPickedGoogleFiles,
  loadSourcesRegistry,
  refreshSingleGoogleSource,
  unlinkSource,
} from '../src/sources/sourceRunner.ts';
import {
  linkedFilesTotals,
  readFirstFilledSheetTab,
  sheetTabsNotice,
  workbookSheetsNotice,
} from '../src/sources/sheetTabs.ts';
import { LINKED_SOURCES_KV_KEY, sheetDeckId } from '../src/sources/sourcesRegistry.ts';
import { memoryStorage, sourceContext } from './helpers/source-context.ts';

const FILE = 'sheet-tabs-1';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const HEADERS = ['Word', 'Meaning', 'Card ID'];

interface Tab {
  title: string;
  sheetId: number;
  values: string[][];
}

/** A Google Sheet held in memory: `tabs` can be renamed, added or deleted between refreshes. */
function fakeSheet(tabs: Tab[]): GoogleSourcesClient {
  const grid = (tab: Tab): GoogleSheetGrid => ({
    spreadsheetId: FILE,
    title: 'Korean',
    sheetTitle: tab.title,
    sheetId: tab.sheetId,
    tabs: tabs.map((t) => ({ title: t.title, sheetId: t.sheetId })),
    modifiedTime: `t${tabs.length}`,
    values: tab.values.map((row) => [...row]),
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
    readSheet: async (_id: string, sheetTab?: string, sheetId?: number) => {
      const tab =
        tabs.find((t) => t.sheetId === sheetId) ??
        tabs.find((t) => t.title === sheetTab) ??
        tabs[0];
      if (!tab) throw new Error('no tabs');
      return grid(tab);
    },
    writeSheetCells: async () => {},
    createSheetFromTemplate: async () => {
      throw new Error('unused');
    },
    exportDocAsMarkdown: async () => {
      throw new Error('unused');
    },
  };
}

function setup(tabs: Tab[], extra: Record<string, unknown> = {}) {
  const client = fakeSheet(tabs);
  const run = sourceContext('dev-a', { getGoogleSourcesClient: async () => client, ...extra });
  return { ...run, client };
}

const PICKED = [{ id: FILE, name: 'Korean', mimeType: SHEET_MIME, url: '' }];

function liveWords(state: ReturnType<typeof createEmptyState>, deckId: string): string[] {
  return [...state.notes.values()]
    .filter((n) => n.deck_id === deckId && !n.archived)
    .map((n) => n.fields['word'] ?? '')
    .sort(compareCodeUnits);
}

function nouns(): Tab {
  return { title: 'Nouns', sheetId: 0, values: [HEADERS, ['나무', 'tree', 'c-1']] };
}
function verbs(): Tab {
  return { title: 'Verbs', sheetId: 812, values: [HEADERS, ['먹다', 'to eat', 'c-2']] };
}

describe('linking a Google Sheet with several tabs', () => {
  it('makes one deck per tab with cards, named "<file> – <tab>"', async () => {
    const empty: Tab = { title: 'Scratch', sheetId: 5, values: [] };
    const { ctx, state } = setup([nouns(), empty, verbs()]);
    const summary = await linkPickedGoogleFiles(PICKED, ctx, {
      defaultNoteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      defaultLanguage: 'ko',
    });
    expect(summary.errors).toEqual([]);

    const mainId = sheetDeckId(FILE);
    // The first tab keeps the id every linked Sheet's deck had before tabs became decks.
    expect(mainId).toBe(uuidv5(FLASH_NAMESPACE_UUID, `gsheet:${FILE}`));
    const verbsId = sheetDeckId(FILE, 812);
    expect([...state.decks.keys()].sort(compareCodeUnits)).toEqual(
      [mainId, verbsId].sort(compareCodeUnits),
    );
    expect(state.decks.get(mainId)?.name).toBe('Korean – Nouns');
    expect(state.decks.get(verbsId)?.name).toBe('Korean – Verbs');
    expect(state.decks.get(mainId)?.source).toMatchObject({ sheet_id: 0, all_tabs: true });
    expect(state.decks.get(verbsId)?.source).toMatchObject({
      sheet_id: 812,
      sheet_tab: 'Verbs',
      all_tabs: true,
    });
    expect(liveWords(state, mainId)).toEqual(['나무']);
    expect(liveWords(state, verbsId)).toEqual(['먹다']);

    // One linked source for the whole Sheet.
    expect(summary.registry.googleSources).toHaveLength(1);
    expect(summary.registry.googleSources[0]).toMatchObject({
      allTabs: true,
      sheetId: 0,
      deckId: mainId,
    });
  });

  it('keeps the file name and the old deck id for a Sheet with one tab', async () => {
    const { ctx, state } = setup([nouns()]);
    await linkPickedGoogleFiles(PICKED, ctx);
    expect([...state.decks.values()].map((d) => [d.id, d.name])).toEqual([
      [sheetDeckId(FILE), 'Korean'],
    ]);
  });

  it('links a Sheet whose first tab is blank from its first tab with cards', async () => {
    const blank: Tab = { title: 'Cover', sheetId: 0, values: [['', '']] };
    const { ctx, state } = setup([blank, { ...verbs(), sheetId: 3 }]);
    const summary = await linkPickedGoogleFiles(PICKED, ctx);
    expect([...state.decks.keys()]).toEqual([sheetDeckId(FILE)]);
    expect(state.decks.get(sheetDeckId(FILE))?.name).toBe('Korean');
    expect(summary.registry.googleSources[0]?.sheetId).toBe(3);
  });

  it('gives a tab with the same headers the mapping chosen for the first tab', async () => {
    const columnMap: SourceColumnMapping[] = [
      { header: 'Word', target: 'field:word' },
      { header: 'Meaning', target: 'field:meaning' },
      { header: 'Card ID', target: 'card_id' },
    ];
    const hanja: Tab = {
      title: 'Hanja',
      sheetId: 40,
      values: [
        ['Hanja', 'Reading', 'Card ID'],
        ['木', '목', 'c-3'],
      ],
    };
    const { ctx, state } = setup([nouns(), verbs(), hanja]);
    await linkPickedGoogleFiles(PICKED, ctx, {
      defaultNoteTypeId: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      defaultLanguage: 'ko',
      columnMap,
    });
    expect(state.decks.get(sheetDeckId(FILE, 812))?.source?.column_map).toEqual(columnMap);
    expect(state.decks.get(sheetDeckId(FILE, 812))?.note_type_id).toBe(
      BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    );
    // Different headers: no mapping is carried over; the headers are matched by name.
    expect(state.decks.get(sheetDeckId(FILE, 40))?.source?.column_map).toBeUndefined();
  });
});

describe('refreshing a Sheet linked with all its tabs', () => {
  async function linked(tabs: Tab[], extra: Record<string, unknown> = {}) {
    const run = setup(tabs, extra);
    const summary = await linkPickedGoogleFiles(PICKED, run.ctx);
    const source = summary.registry.googleSources[0] as LinkedGoogleSource;
    return { ...run, source };
  }

  it('follows a renamed tab and adds a deck for a tab added later', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state, source } = await linked(tabs);
    const verbsTab = tabs[1] as Tab;
    verbsTab.title = 'Action verbs';
    verbsTab.values.push(['가다', 'to go', 'c-4']);
    tabs.push({ title: 'Phrases', sheetId: 900, values: [HEADERS, ['안녕', 'hi', 'c-5']] });

    await refreshSingleGoogleSource(source, ctx, { force: true });

    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['가다', '먹다']);
    expect(state.decks.get(sheetDeckId(FILE, 812))?.source?.sheet_tab).toBe('Action verbs');
    // The deck keeps the name it was made with.
    expect(state.decks.get(sheetDeckId(FILE, 812))?.name).toBe('Korean – Verbs');
    expect(state.decks.get(sheetDeckId(FILE, 900))?.name).toBe('Korean – Phrases');
    expect(state.decks.size).toBe(3);
  });

  it('holds archiving a deleted tab’s notes when no one can be asked', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state, source } = await linked(tabs);
    tabs.splice(1, 1);
    const res = await refreshSingleGoogleSource(source, ctx, { force: true });
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다']);
    expect(res.warnings.find((w) => w.code === 'archive_held')?.message).toMatch(
      /tab was deleted.*would archive 1 note/,
    );
    // The deck stays.
    expect(state.decks.get(sheetDeckId(FILE, 812))?.archived).toBe(false);
  });

  it('archives a deleted tab’s notes once the user says Continue, and not on Cancel', async () => {
    const asked: string[] = [];
    let answer = false;
    const tabs = [nouns(), verbs()];
    const { ctx, state, source } = await linked(tabs);
    const confirming = {
      ...ctx,
      confirmArchive: async (req: { sourceName: string; notesArchived: number }) => {
        asked.push(`${req.sourceName}:${req.notesArchived}`);
        return answer;
      },
    };
    tabs.splice(1, 1);
    await refreshSingleGoogleSource(source, confirming, { force: true });
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다']);

    answer = true;
    const res = await refreshSingleGoogleSource(source, confirming, { force: true });
    expect(asked).toEqual(['Korean – Verbs:1', 'Korean – Verbs:1']);
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual([]);
    expect(res.notesTouched).toBe(1);
    // The first tab's deck is untouched.
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무']);
  });

  it('still refreshes the other tabs when one tab’s deck is archived', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state, source } = await linked(tabs);
    ctx.emitEvents([
      ctx
        .getEventFactory()
        .create('DeckSettingsChanged', { deck_id: sheetDeckId(FILE), archived: true }, 9000),
    ]);
    (tabs[1] as Tab).values.push(['자다', 'to sleep', 'c-6']);
    const res = await refreshSingleGoogleSource(source, ctx, { force: true });
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다', '자다']);
    expect(res.warnings.some((w) => w.code === 'deck_archived')).toBe(true);
    expect(source.skipReason).toBeUndefined();
  });
});

describe('re-linking a Sheet after Unlink', () => {
  // Unlink drops the saved row; linking again starts from a row that knows only the file.
  const relinkRow = (): LinkedGoogleSource => ({
    id: `gsheet:${FILE}`,
    kind: 'google_sheets',
    fileId: FILE,
    name: 'Korean',
    uri: '',
    allTabs: true,
  });

  it('keeps each tab in its own deck when the tabs were reordered', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state } = setup(tabs);
    await linkPickedGoogleFiles(PICKED, ctx);
    tabs.reverse();
    const row = relinkRow();
    const res = await refreshSingleGoogleSource(row, ctx, { force: true });
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무']);
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다']);
    expect(res.warnings.some((w) => w.code === 'archive_held')).toBe(false);
    expect(row.sheetId).toBe(0);
  });

  it('archives nothing in an existing deck without the archive preview', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state } = setup(tabs);
    await linkPickedGoogleFiles(PICKED, ctx);
    // The main tab is gone, so another tab is read into the main deck: its notes would go.
    tabs.splice(0, 1);
    const res = await refreshSingleGoogleSource(relinkRow(), ctx, { force: true });
    expect(liveWords(state, sheetDeckId(FILE))).toContain('나무');
    expect(res.warnings.find((w) => w.code === 'archive_held')?.message).toMatch(
      /would archive 1 note/,
    );

    const asked: number[] = [];
    const confirming = {
      ...ctx,
      confirmArchive: async (req: { notesArchived: number }) => {
        asked.push(req.notesArchived);
        return true;
      },
    };
    await refreshSingleGoogleSource(relinkRow(), confirming, { force: true });
    expect(asked).toEqual([1]);
    expect(liveWords(state, sheetDeckId(FILE))).not.toContain('나무');
  });
});

describe('linking a Sheet again after Unlink archived its decks (owner, 6 Dec 2026)', () => {
  /** Links the Sheet, then unlinks it and archives its decks, as the Unlink pop-up does. */
  async function unlinkedAndArchived(tabs: Tab[]) {
    const run = setup(tabs);
    await linkPickedGoogleFiles(PICKED, run.ctx);
    await unlinkSource('google', `gsheet:${FILE}`, run.ctx);
    const f = run.ctx.getEventFactory();
    run.ctx.emitEvents(
      [sheetDeckId(FILE), sheetDeckId(FILE, 812)]
        .filter((id) => run.state.decks.has(id))
        .map((deck_id) => f.create('DeckSettingsChanged', { deck_id, archived: true }, 9000)),
    );
    return run;
  }

  it('restores every tab deck with cards and links them again', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state } = await unlinkedAndArchived(tabs);
    expect(state.decks.get(sheetDeckId(FILE, 812))?.archived).toBe(true);
    (tabs[1] as Tab).values.push(['자다', 'to sleep', 'c-6']);

    const summary = await linkPickedGoogleFiles(PICKED, ctx);

    for (const id of [sheetDeckId(FILE), sheetDeckId(FILE, 812)]) {
      expect(state.decks.get(id)?.archived).toBe(false);
      expect(state.decks.get(id)?.source?.kind).toBe('google_sheets');
    }
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다', '자다']);
    expect(summary.registry.googleSources.map((s) => s.fileId)).toEqual([FILE]);
    expect(summary.registry.googleSources[0]?.skipReason).toBeUndefined();
  });

  it('restores the deck of a Sheet with one tab', async () => {
    const { ctx, state } = await unlinkedAndArchived([nouns()]);
    expect(state.decks.get(sheetDeckId(FILE))?.archived).toBe(true);
    await linkPickedGoogleFiles(PICKED, ctx);
    expect(state.decks.get(sheetDeckId(FILE))?.archived).toBe(false);
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무']);
  });

  it('leaves a deck archived when its tab is now empty', async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state } = await unlinkedAndArchived(tabs);
    (tabs[1] as Tab).values = [HEADERS];
    const summary = await linkPickedGoogleFiles(PICKED, ctx);
    expect(state.decks.get(sheetDeckId(FILE))?.archived).toBe(false);
    expect(state.decks.get(sheetDeckId(FILE, 812))?.archived).toBe(true);
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다']);
    expect(summary.registry.googleSources[0]?.warnings?.map((w) => w.code)).toContain(
      'deck_archived',
    );
  });

  it('restores the deck of a Sheet linked before tabs became decks, unless its tab is empty', async () => {
    const tabs = [nouns()];
    const { ctx, state } = setup(tabs);
    const legacy = (): LinkedGoogleSource => ({
      id: `gsheet:${FILE}`,
      kind: 'google_sheets',
      fileId: FILE,
      name: 'Korean',
      uri: '',
      sheetTab: 'Nouns',
    });
    await refreshSingleGoogleSource(legacy(), ctx, { force: true });
    const archive = () =>
      ctx.emitEvents([
        ctx
          .getEventFactory()
          .create('DeckSettingsChanged', { deck_id: sheetDeckId(FILE), archived: true }, 9000),
      ]);
    archive();
    (tabs[0] as Tab).values = [HEADERS];
    const empty = await refreshSingleGoogleSource(legacy(), ctx, {
      force: true,
      restoreArchived: true,
    });
    expect(state.decks.get(sheetDeckId(FILE))?.archived).toBe(true);
    expect(empty.warnings.map((w) => w.code)).toEqual(['deck_archived']);
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무']);

    (tabs[0] as Tab).values = [HEADERS, ['나무', 'tree', 'c-1'], ['물', 'water', 'c-7']];
    await refreshSingleGoogleSource(legacy(), ctx, { force: true, restoreArchived: true });
    expect(state.decks.get(sheetDeckId(FILE))?.archived).toBe(false);
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무', '물']);
  });

  it('a link that leaves the deck archived says so on the row, not "synced" with 0 changes', async () => {
    const tabs = [nouns()];
    const { ctx } = setup(tabs);
    const source: LinkedGoogleSource = {
      id: `gsheet:${FILE}`,
      kind: 'google_sheets',
      fileId: FILE,
      name: 'Korean',
      uri: '',
      sheetTab: 'Nouns',
    };
    await refreshSingleGoogleSource(source, ctx, { force: true });
    expect(source.lastStatus).toBe('synced');
    ctx.emitEvents([
      ctx
        .getEventFactory()
        .create('DeckSettingsChanged', { deck_id: sheetDeckId(FILE), archived: true }, 9000),
    ]);
    (tabs[0] as Tab).values = [HEADERS];
    const res = await refreshSingleGoogleSource(source, ctx, {
      force: true,
      restoreArchived: true,
    });
    expect(res.notesTouched).toBe(0);
    expect(source).toMatchObject({ lastStatus: 'idle', skipReason: 'archived' });
    expect(source.lastError).toMatch(/archived/);
    expect(source.warnings?.map((w) => w.code)).toEqual(['deck_archived']);
  });

  it('a refresh, unlike a link, still leaves an archived deck alone', async () => {
    const tabs = [nouns()];
    const run = setup(tabs);
    const summary = await linkPickedGoogleFiles(PICKED, run.ctx);
    const source = summary.registry.googleSources[0] as LinkedGoogleSource;
    run.ctx.emitEvents([
      run.ctx
        .getEventFactory()
        .create('DeckSettingsChanged', { deck_id: sheetDeckId(FILE), archived: true }, 9000),
    ]);
    tabs[0]?.values.push(['물', 'water', 'c-7']);
    await refreshSingleGoogleSource(source, run.ctx, { force: true });
    expect(run.state.decks.get(sheetDeckId(FILE))?.archived).toBe(true);
    expect(liveWords(run.state, sheetDeckId(FILE))).toEqual(['나무']);
  });
});

describe('Sheets linked before tabs became decks', () => {
  it('keep reading their one tab', async () => {
    const { ctx, state } = setup([nouns(), verbs()]);
    const legacy: LinkedGoogleSource = {
      id: `gsheet:${FILE}`,
      kind: 'google_sheets',
      fileId: FILE,
      name: 'Korean',
      uri: '',
      sheetTab: 'Nouns',
    };
    await refreshSingleGoogleSource(legacy, ctx, { force: true });
    expect([...state.decks.keys()]).toEqual([sheetDeckId(FILE)]);
    expect(state.decks.get(sheetDeckId(FILE))?.name).toBe('Korean');
    expect(state.decks.get(sheetDeckId(FILE))?.source?.all_tabs).toBeUndefined();
    expect(legacy.allTabs).toBeUndefined();
  });
});

describe('a Sheet linked with all its tabs on another device', () => {
  it('becomes one all-tabs row keyed by its main deck, whichever deck comes first', async () => {
    const { ctx, emitted } = setup([verbs(), nouns()]);
    await linkPickedGoogleFiles(PICKED, ctx);
    // Device B gets the events with the second tab's deck first.
    const stateB = createEmptyState();
    const created = emitted.filter((e) => e.type === 'DeckCreated');
    applyEvents(stateB, [...created].reverse());
    applyEvents(
      stateB,
      emitted.filter((e) => e.type !== 'DeckCreated'),
    );
    const registry = await loadSourcesRegistry({ storage: memoryStorage() } as never, stateB);
    expect(registry.googleSources).toHaveLength(1);
    expect(registry.googleSources[0]).toMatchObject({
      allTabs: true,
      deckId: sheetDeckId(FILE),
      sheetId: 812,
      sheetTab: 'Verbs',
    });
  });

  it('turns a row saved here before into an all-tabs row', async () => {
    const { ctx } = setup([nouns(), verbs()]);
    await linkPickedGoogleFiles(PICKED, ctx);
    const storage = memoryStorage();
    await storage.setKv(LINKED_SOURCES_KV_KEY, {
      googleSources: [
        {
          id: `gsheet:${FILE}`,
          kind: 'google_sheets',
          fileId: FILE,
          name: 'Korean',
          uri: '',
          deckId: sheetDeckId(FILE),
        },
      ],
    });
    const registry = await loadSourcesRegistry({ storage } as never, ctx.getState());
    expect(registry.googleSources[0]).toMatchObject({ allTabs: true, sheetId: 0 });
  });
});

describe('counting what a link brought in', () => {
  // Owner's Pixel, 5 Dec 2026: the tablet linked the Sheet; the Pixel, reset while syncing, had
  // part of the tablet's link back from Drive when it linked the same Sheet. Card IDs give the
  // same note ids, so those notes were unchanged and the link's own count fell short.
  it('counts every note the decks hold, not only the notes this link changed', async () => {
    const tablet = setup([nouns(), verbs()]);
    await linkPickedGoogleFiles(PICKED, tablet.ctx);

    const pixel = setup([nouns(), verbs()]);
    const nounsDeck = sheetDeckId(FILE);
    // Sync has applied the tablet's first tab so far.
    pixel.ctx.emitEvents(
      tablet.emitted.filter(
        (e) =>
          (e.type === 'DeckCreated' && e.payload.deck_id === nounsDeck) ||
          (e.type === 'NoteUpserted' && e.payload.deck_id === nounsDeck),
      ),
    );
    const summary = await linkPickedGoogleFiles(PICKED, pixel.ctx);

    expect(summary.importedNotes).toBe(1);
    expect(linkedFilesTotals(pixel.state, [FILE])).toEqual({ notes: 2, decks: 2 });
  });

  it('counts nothing for a file with no deck', () => {
    const { state } = setup([]);
    expect(linkedFilesTotals(state, [FILE])).toEqual({ notes: 0, decks: 0 });
  });
});

describe('the tabs notice', () => {
  it('says each tab becomes a deck and names the tabs it knows', () => {
    expect(sheetTabsNotice()).toBe(
      'Each tab becomes its own deck. Tabs with nothing in them are skipped.',
    );
    expect(sheetTabsNotice(['Nouns'])).toContain('one tab (“Nouns”): 1 deck');
    expect(sheetTabsNotice(['Nouns', 'Verbs', 'Notes'])).toContain(
      '3 tabs (“Nouns”, “Verbs”, “Notes”): up to 3 decks',
    );
    expect(workbookSheetsNotice(['A', 'B'])).toContain('2 sheets with cards (“A”, “B”): 2 decks');
    expect(workbookSheetsNotice(['A'])).toBe('Each sheet becomes its own deck.');
  });

  it('maps the first tab with cards, and says so when every tab is empty', async () => {
    const blank: Tab = { title: 'Cover', sheetId: 0, values: [] };
    const grid = await readFirstFilledSheetTab(fakeSheet([blank, verbs()]), FILE);
    expect(grid.sheetTitle).toBe('Verbs');
    expect(grid.tabs?.map((t) => t.title)).toEqual(['Cover', 'Verbs']);
    await expect(readFirstFilledSheetTab(fakeSheet([blank]), FILE)).rejects.toThrow(
      /Every tab of this Sheet is empty/,
    );
  });
});

describe('a linked Sheet whose deck was deleted (#260)', () => {
  async function linkedThenDeleted(tabs: Tab[], deckId: string) {
    const run = setup(tabs);
    const summary = await linkPickedGoogleFiles(PICKED, run.ctx);
    const source = summary.registry.googleSources[0] as LinkedGoogleSource;
    const f = run.ctx.getEventFactory();
    run.ctx.emitEvents([
      f.create(
        'DeckSettingsChanged',
        { deck_id: deckId, settings: { new_cards_per_day: 3 } },
        8000,
      ),
      f.create('DeckDeleted', { deck_id: deckId }, 9000),
    ]);
    return { ...run, source };
  }

  it('a refresh leaves the deck deleted, and linking again brings it back with its settings', async () => {
    const tabs = [nouns()];
    const { ctx, state, source } = await linkedThenDeleted(tabs, sheetDeckId(FILE));
    tabs[0]?.values.push(['물', 'water', 'c-7']);
    const res = await refreshSingleGoogleSource(source, ctx, { force: true });
    expect(res.updated).toBe(false);
    expect(state.decks.has(sheetDeckId(FILE))).toBe(false);
    expect(source.skipReason).toBe('deleted');
    expect(source.lastError).toMatch(/was deleted\. Link this source again/);

    await linkPickedGoogleFiles(PICKED, ctx);
    const back = state.decks.get(sheetDeckId(FILE));
    expect(back?.archived).toBe(false);
    expect(back?.settings.new_cards_per_day).toBe(3);
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무', '물']);
  });

  it("a deleted tab's deck stays deleted while the other tabs refresh, until the Sheet is linked again", async () => {
    const tabs = [nouns(), verbs()];
    const { ctx, state, source } = await linkedThenDeleted(tabs, sheetDeckId(FILE, 812));
    (tabs[0] as Tab).values.push(['물', 'water', 'c-7']);
    const res = await refreshSingleGoogleSource(source, ctx, { force: true });
    expect(liveWords(state, sheetDeckId(FILE))).toEqual(['나무', '물']);
    expect(state.decks.has(sheetDeckId(FILE, 812))).toBe(false);
    expect(res.warnings.some((w) => w.code === 'deck_deleted')).toBe(true);
    expect(source.skipReason).toBeUndefined();

    await linkPickedGoogleFiles(PICKED, ctx);
    expect(state.decks.get(sheetDeckId(FILE, 812))?.archived).toBe(false);
    expect(liveWords(state, sheetDeckId(FILE, 812))).toEqual(['먹다']);
  });
});
