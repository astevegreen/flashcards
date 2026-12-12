// W12 fallout: a Sheet pull checks for a deleted or archived deck at two points (after the media
// downloads, and after the archive preview), on both the one-tab and the all-tabs path. Whichever
// way the deck went, the pull writes nothing to it and the row says why.
import { compareCodeUnits, type KnownEvent } from '@flash/core';
import type { GoogleSheetGrid, GoogleSourcesClient, LinkedGoogleSource } from '@flash/platform';
import { describe, expect, it } from 'vitest';
import {
  linkPickedGoogleFiles,
  refreshSingleGoogleSource,
  type SourceRunContext,
} from '../src/sources/sourceRunner.ts';
import { sheetDeckId } from '../src/sources/sourcesRegistry.ts';
import { memoryStorage, sourceContext } from './helpers/source-context.ts';

const FILE = 'sheet-gone';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const PICKED = [{ id: FILE, name: 'Korean', mimeType: SHEET_MIME, url: '' }];
const HEADERS = ['Word', 'Meaning', 'Image', 'Card ID'];

interface Tab {
  title: string;
  sheetId: number;
  rows: string[][];
}

/** A Sheet held in memory; its tabs, rows and `modifiedTime` can change between pulls. */
function fakeSheet(tabs: Tab[], sheet: { modifiedTime: string }): GoogleSourcesClient {
  const grid = (tab: Tab): GoogleSheetGrid => ({
    spreadsheetId: FILE,
    title: 'Korean',
    sheetTitle: tab.title,
    sheetId: tab.sheetId,
    tabs: tabs.map((t) => ({ title: t.title, sheetId: t.sheetId })),
    values: tab.rows.map((r) => [...r]),
    readOnly: true,
    embeddedImageRows: [],
    modifiedTime: sheet.modifiedTime,
  });
  return {
    getFileMetadata: async () => ({
      id: FILE,
      name: 'Korean',
      mimeType: SHEET_MIME,
      canEdit: false,
      modifiedTime: sheet.modifiedTime,
    }),
    readSheet: async (_file, _title, sheetId) => {
      const tab = tabs.find((t) => t.sheetId === sheetId) ?? tabs[0];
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

type Outcome = 'deleted' | 'archived';

/**
 * A linked Sheet whose image downloads can run `during` (once, then reset), so a test deletes or
 * archives the deck while the pull waits on the network.
 */
async function linkedSheet(tabs: Tab[]) {
  const sheet = { modifiedTime: 'T1' };
  const client = fakeSheet(tabs, sheet);
  let fetches = 0;
  let during: (() => void) | undefined;
  const media = new Set<string>();
  const { ctx, state, emitted } = sourceContext('dev-g', {
    storage: {
      ...memoryStorage(),
      putMedia: async (blob: { hash: string }) => {
        media.add(blob.hash);
      },
      getMedia: async (hash: string) => (media.has(hash) ? { hash } : undefined),
    },
    getGoogleSourcesClient: async () => client,
    fetchAndCacheHttpsImage: async () => {
      fetches += 1;
      const run = during;
      during = undefined;
      run?.();
      const hash = fetches.toString(16).padStart(64, '0');
      return { hash, ext: 'png', mime: 'image/png', size: 1, bytes: new Uint8Array([fetches]) };
    },
  });
  const summary = await linkPickedGoogleFiles(PICKED, ctx);
  const row = summary.registry.googleSources[0];
  if (!row) throw new Error('not linked');
  /** Deletes or archives `deckId`; returns how many events were emitted up to then. */
  let mark = -1;
  const take = (deckId: string, outcome: Outcome) => {
    const f = ctx.getEventFactory();
    ctx.emitEvents([
      outcome === 'deleted'
        ? f.create('DeckDeleted', { deck_id: deckId }, 5000)
        : f.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, 5000),
    ]);
    mark = emitted.length;
  };
  return {
    ctx,
    state,
    row,
    sheet,
    onFetch: (fn: () => void) => {
      during = fn;
    },
    take,
    /** The events emitted after the deck was taken away. */
    written: (): KnownEvent[] => emitted.slice(mark),
  };
}

function words(state: ReturnType<typeof sourceContext>['state'], deckId: string): string[] {
  return [...state.notes.values()]
    .filter((n) => n.deck_id === deckId && !n.archived)
    .map((n) => n.fields['word'] ?? '')
    .sort(compareCodeUnits);
}

const message: Record<Outcome, RegExp> = { deleted: /was deleted/, archived: /archived/i };

describe('a one-tab Sheet whose deck goes while its images download', () => {
  for (const outcome of ['deleted', 'archived'] as const) {
    it(`stops when the deck is ${outcome}`, async () => {
      const rows = [HEADERS, ['나무', 'tree', 'https://example.com/a.png', 'c-1']];
      const s = await linkedSheet([{ title: 'Nouns', sheetId: 0, rows }]);
      const deckId = sheetDeckId(FILE);
      // A row linked before tabs became decks, with a new image to download.
      rows.push(['물', 'water', 'https://example.com/b.png', 'c-2']);
      const legacy: LinkedGoogleSource = {
        id: `gsheet:${FILE}`,
        kind: 'google_sheets',
        fileId: FILE,
        name: 'Korean',
        uri: '',
        deckId,
        lastModifiedTime: 'T1',
      };
      s.sheet.modifiedTime = 'T2';
      s.onFetch(() => s.take(deckId, outcome));

      const res = await refreshSingleGoogleSource(legacy, s.ctx, { force: true });

      expect(res.updated).toBe(false);
      expect(s.written()).toEqual([]);
      expect(legacy.skipReason).toBe(outcome);
      expect(legacy.lastStatus).toBe('idle');
      expect(legacy.lastError).toMatch(message[outcome]);
      // Not marked synced: once the deck is back, the next refresh pulls this version.
      expect(legacy.lastModifiedTime).toBe('T1');
      if (outcome === 'archived') expect(s.state.decks.get(deckId)?.archived).toBe(true);
      else expect(s.state.decks.has(deckId)).toBe(false);
    });
  }
});

describe('a one-tab Sheet whose deck is archived during the archive preview', () => {
  it('stops and archives none of its notes', async () => {
    const rows = [
      HEADERS.filter((h) => h !== 'Image'),
      ['나무', 'tree', 'c-1'],
      ['물', 'water', 'c-2'],
    ];
    const s = await linkedSheet([{ title: 'Nouns', sheetId: 0, rows }]);
    const deckId = sheetDeckId(FILE);
    rows.splice(2, 1);
    const legacy: LinkedGoogleSource = {
      id: `gsheet:${FILE}`,
      kind: 'google_sheets',
      fileId: FILE,
      name: 'Korean',
      uri: '',
    };
    let asked = 0;
    const archiving: SourceRunContext = {
      ...s.ctx,
      confirmArchive: async () => {
        asked += 1;
        s.take(deckId, 'archived');
        return true;
      },
    };

    const res = await refreshSingleGoogleSource(legacy, archiving, { force: true });

    expect(asked).toBe(1);
    expect(res.updated).toBe(false);
    expect(s.written()).toEqual([]);
    expect(words(s.state, deckId)).toEqual(['나무', '물'].sort(compareCodeUnits));
    expect(legacy.skipReason).toBe('archived');
    expect(legacy.lastError).toMatch(/archived/i);
  });
});

describe('an all-tabs Sheet whose main deck goes while its images download', () => {
  for (const outcome of ['deleted', 'archived'] as const) {
    it(`stops, and the row says the deck was ${outcome} instead of synced`, async () => {
      const rows = [HEADERS, ['나무', 'tree', 'https://example.com/a.png', 'c-1']];
      const s = await linkedSheet([{ title: 'Nouns', sheetId: 0, rows }]);
      const deckId = sheetDeckId(FILE);
      expect(s.row.allTabs).toBe(true);
      expect(s.row.lastModifiedTime).toBe('T1');
      rows.push(['물', 'water', 'https://example.com/b.png', 'c-2']);
      s.sheet.modifiedTime = 'T2';
      s.onFetch(() => s.take(deckId, outcome));

      const res = await refreshSingleGoogleSource(s.row, s.ctx, { force: true });

      expect(res.updated).toBe(false);
      expect(s.written()).toEqual([]);
      expect(s.row.lastStatus).toBe('idle');
      expect(s.row.skipReason).toBe(outcome);
      expect(s.row.lastError).toMatch(message[outcome]);
      expect(s.row.warnings?.map((w) => w.code)).toEqual([`deck_${outcome}`]);
      expect(s.row.lastModifiedTime).toBe('T1');
    });
  }

  it('pulls the Sheet into the deck once it is restored', async () => {
    const rows = [HEADERS, ['나무', 'tree', 'https://example.com/a.png', 'c-1']];
    const s = await linkedSheet([{ title: 'Nouns', sheetId: 0, rows }]);
    const deckId = sheetDeckId(FILE);
    rows.push(['물', 'water', 'https://example.com/b.png', 'c-2']);
    s.sheet.modifiedTime = 'T2';
    s.onFetch(() => s.take(deckId, 'archived'));
    await refreshSingleGoogleSource(s.row, s.ctx, { force: true });
    expect(words(s.state, deckId)).toEqual(['나무']);

    const f = s.ctx.getEventFactory();
    s.ctx.emitEvents([f.create('DeckSettingsChanged', { deck_id: deckId, archived: false }, 6000)]);
    // A plain refresh: the Sheet's modifiedTime is the one the stopped pull read.
    await refreshSingleGoogleSource(s.row, s.ctx);

    expect(words(s.state, deckId)).toEqual(['나무', '물'].sort(compareCodeUnits));
    expect(s.row.lastStatus).toBe('synced');
    expect(s.row.skipReason).toBeUndefined();
    expect(s.row.lastModifiedTime).toBe('T2');
  });

  it('still pulls the other tabs when only the main deck goes', async () => {
    const nouns = [HEADERS, ['나무', 'tree', 'https://example.com/a.png', 'c-1']];
    const verbs = [HEADERS.filter((h) => h !== 'Image'), ['가다', 'to go', 'c-3']];
    const s = await linkedSheet([
      { title: 'Nouns', sheetId: 0, rows: nouns },
      { title: 'Verbs', sheetId: 7, rows: verbs },
    ]);
    const mainId = sheetDeckId(FILE);
    const verbsId = sheetDeckId(FILE, 7);
    expect(words(s.state, verbsId)).toEqual(['가다']);
    nouns.push(['물', 'water', 'https://example.com/b.png', 'c-2']);
    verbs.push(['오다', 'to come', 'c-4']);
    s.onFetch(() => s.take(mainId, 'archived'));

    const res = await refreshSingleGoogleSource(s.row, s.ctx, { force: true });

    expect(res.updated).toBe(true);
    expect(words(s.state, mainId)).toEqual(['나무']);
    expect(words(s.state, verbsId)).toEqual(['가다', '오다'].sort(compareCodeUnits));
    expect(s.written().some((e) => 'deck_id' in e.payload && e.payload.deck_id === mainId)).toBe(
      false,
    );
    // The Sheet still refreshes through its other deck; the row names the archived tab.
    expect(s.row.lastStatus).toBe('synced');
    expect(s.row.skipReason).toBeUndefined();
    expect(s.row.warnings?.find((w) => w.code === 'deck_archived')?.message).toMatch(/^"Nouns": /);
  });
});
