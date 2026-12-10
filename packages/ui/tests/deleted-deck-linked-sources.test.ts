import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  replayAllEvents,
  type CollectionState,
  type KnownEvent,
  type SourceRef,
} from '@flash/core';
import { exportFlashpkg } from '@flash/core/flashpkg';
import type { PlatformServices, Storage } from '@flash/platform';
import { describe, expect, it } from 'vitest';
import type { LocalFolderSourcesAdapter, ScannedLocalFileDescriptor } from '@flash/platform';
import {
  linkGoogleDriveFile,
  refreshSingleGoogleDriveFileSource,
} from '../src/sources/googleDriveFileSource.ts';
import {
  linkAndScanLocalFolder,
  loadSourcesRegistry,
  refreshSinglePackageSubscription,
  saveSourcesRegistry,
  scanSingleLocalFolder,
  subscribeToPackageUrl,
} from '../src/sources/sourceRunner.ts';
import { setupDrive } from './helpers/drive-sources.ts';

/**
 * #265: a deck deleted on one device must not come back through a source still saved on another,
 * whichever order the unlink and the delete reach it; and a package refresh leaves it deleted.
 */

function memoryStorage(): Storage {
  const kv = new Map<string, unknown>();
  return {
    putMedia: async () => {},
    getKv: async <T = unknown>(k: string) => structuredClone(kv.get(k)) as T | undefined,
    setKv: async (k: string, v: unknown) => {
      kv.set(k, structuredClone(v));
    },
    deleteKv: async (k: string) => {
      kv.delete(k);
    },
  } as unknown as Storage;
}

const LINKED: Record<string, SourceRef> = {
  'deck-sheet': { kind: 'google_sheets', external_id: 'sheet-1' },
  'deck-onedrive': { kind: 'onedrive_file', external_id: 'od-1' },
  'deck-dropbox': { kind: 'dropbox_file', external_id: 'dbx-1' },
  'deck-drive': { kind: 'google_drive_file', external_id: 'gd-1' },
};

function device(id: string, seed: readonly KnownEvent[]) {
  const state = replayAllEvents([...seed]);
  const factory = createEventFactory(id, 0, createHlcState(id, 5000));
  const platform = { storage: memoryStorage() } as unknown as PlatformServices;
  return { state, factory, platform };
}

function seedDecks(): KnownEvent[] {
  const author = createEventFactory('dev-seed', 0, createHlcState('dev-seed', 1000));
  return Object.entries(LINKED).map(([deckId, source]) =>
    author.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: `Deck ${deckId}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        source,
        created_at: 1000,
      },
      1000,
    ),
  );
}

function linkedIds(reg: Awaited<ReturnType<typeof loadSourcesRegistry>>): string[] {
  return [
    ...reg.googleSources.map((s) => s.fileId),
    ...(reg.oneDriveSources ?? []).map((s) => s.itemId),
    ...(reg.dropboxSources ?? []).map((s) => s.fileId),
    ...(reg.googleDriveFiles ?? []).map((s) => s.fileId),
  ].toSorted(compareCodeUnits);
}

describe('a deck unlinked and deleted on another device', () => {
  for (const order of ['unlink, then delete', 'delete, then unlink'] as const) {
    it(`drops its saved row here (${order} arrive)`, async () => {
      const seed = seedDecks();
      const a = device('dev-a', seed);
      const b = device('dev-b', seed);
      // Device B saved every source in its own registry.
      const saved = await loadSourcesRegistry(b.platform, b.state);
      expect(linkedIds(saved)).toEqual(['dbx-1', 'gd-1', 'od-1', 'sheet-1']);
      await saveSourcesRegistry(b.platform, saved);

      // Device A unlinks each deck, then archives and deletes it.
      const unlinks: KnownEvent[] = [];
      const deletes: KnownEvent[] = [];
      for (const deckId of Object.keys(LINKED)) {
        unlinks.push(
          a.factory.create('SourceUnlinked', { target_kind: 'deck', target_id: deckId }, 6000),
        );
      }
      for (const deckId of Object.keys(LINKED)) {
        deletes.push(
          a.factory.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, 7000),
          a.factory.create('DeckDeleted', { deck_id: deckId }, 8000),
        );
      }
      const batches = order === 'unlink, then delete' ? [unlinks, deletes] : [deletes, unlinks];
      let state: CollectionState = b.state;
      for (const batch of batches) state = applyEvents(state, batch);
      expect(state.decks.size).toBe(0);

      const after = await loadSourcesRegistry(b.platform, state);
      expect(linkedIds(after)).toEqual([]);
    });
  }

  it('keeps a deleted deck’s row while the deck still carries its source', async () => {
    const seed = seedDecks();
    const b = device('dev-b', seed);
    await saveSourcesRegistry(b.platform, await loadSourcesRegistry(b.platform, b.state));
    const state = applyEvents(
      b.state,
      Object.keys(LINKED).flatMap((deckId) => [
        b.factory.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, 7000),
        b.factory.create('DeckDeleted', { deck_id: deckId }, 8000),
      ]),
    );
    // The row stays and says "Deck deleted" on refresh (#278); a relink brings the deck back.
    expect(linkedIds(await loadSourcesRegistry(b.platform, state))).toEqual([
      'dbx-1',
      'gd-1',
      'od-1',
      'sheet-1',
    ]);
  });
});

describe('a .flashpkg URL subscription whose deck was deleted', () => {
  const URL = 'https://example.com/words.flashpkg';

  function packageBytes(): Uint8Array {
    const author = createEventFactory('dev-author', 0, createHlcState('dev-author', 1000));
    const authored = replayAllEvents([
      author.create(
        'DeckCreated',
        { deck_id: 'src', name: 'Words', note_type_id: 'preset:vocab-ko', language: 'ko' },
        1000,
      ),
      author.create(
        'NoteUpserted',
        {
          note_id: 'n1',
          deck_id: 'src',
          source_key: 'k1',
          fields: { word: '나무', meaning: 'tree' },
          tags: [],
          provenance: { source: 'import', reviewed: true },
          created_order: 0,
        },
        1001,
      ),
    ]);
    return exportFlashpkg(authored, { deckId: 'src', packageId: 'pkg:words' });
  }

  function setup() {
    const bytes = packageBytes();
    const state = createEmptyState();
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', 2000));
    const emitted: KnownEvent[] = [];
    const ctx = {
      platform: {
        storage: memoryStorage(),
        getPackageFetcher: async () => ({
          fetchPackage: async () => ({ bytes, notModified: false }),
        }),
      } as unknown as PlatformServices,
      getState: () => state,
      getEventFactory: () => factory,
      emitEvents: (events: readonly KnownEvent[]) => {
        emitted.push(...events);
        applyEvents(state, events);
      },
    };
    return { ctx, state, factory, emitted };
  }

  it('a refresh leaves it deleted and says so; subscribing again brings it back', async () => {
    const { ctx, state, factory, emitted } = setup();
    const { subscription } = await subscribeToPackageUrl(URL, ctx);
    const deckId = [...state.decks.keys()][0];
    if (!deckId) throw new Error('no deck');
    ctx.emitEvents([
      factory.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, 3000),
      factory.create('DeckDeleted', { deck_id: deckId }, 4000),
    ]);
    emitted.length = 0;

    await refreshSinglePackageSubscription(subscription, ctx, { force: true });
    expect(emitted.filter((e) => e.type === 'DeckCreated' || e.type === 'NoteUpserted')).toEqual(
      [],
    );
    expect(state.decks.has(deckId)).toBe(false);
    expect(subscription.warnings).toEqual([
      { code: 'deck_deleted', message: expect.stringContaining('"Words" was deleted') },
    ]);

    await subscribeToPackageUrl(URL, ctx);
    expect(state.decks.get(deckId)?.name).toBe('Words');
  });
});

/** A package of two decks, "Nouns" and "Verbs". */
function twoDeckPackage(version: string): Uint8Array {
  const author = createEventFactory('dev-author', 0, createHlcState('dev-author', 1000));
  const decks = [
    ['nouns', 'Nouns', '나무'],
    ['verbs', 'Verbs', '가다'],
  ] as const;
  const events: KnownEvent[] = decks.flatMap(([deckId, name, word], i) => [
    author.create(
      'DeckCreated',
      { deck_id: deckId, name, note_type_id: 'preset:vocab-ko', language: 'ko' },
      1000 + i,
    ),
    author.create(
      'NoteUpserted',
      {
        note_id: `n-${deckId}`,
        deck_id: deckId,
        source_key: word,
        fields: { word, meaning: name },
        tags: [],
        provenance: { source: 'import', reviewed: true },
        created_order: 0,
      },
      1010 + i,
    ),
  ]);
  return exportFlashpkg(replayAllEvents(events), { packageId: 'pkg:two', name: 'Two', version });
}

function deckNamed(state: CollectionState, name: string): string | undefined {
  return [...state.decks.values()].find((d) => d.name === name)?.id;
}

function deleteDeck(
  ctx: { emitEvents: (e: readonly KnownEvent[]) => void },
  factory: ReturnType<typeof createEventFactory>,
  deckId: string,
): void {
  ctx.emitEvents([
    factory.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, 3000),
    factory.create('DeckDeleted', { deck_id: deckId }, 4000),
  ]);
}

describe('a linked .flashpkg file one of whose decks was deleted', () => {
  it('a Drive refresh leaves it deleted; linking the file again brings it back', async () => {
    const { drive, ctx, state } = setupDrive();
    const factory = ctx.getEventFactory();
    const FILE = { id: 'pkg-2', name: 'two.flashpkg', mimeType: 'application/octet-stream' };
    drive.put(FILE.id, FILE.name, FILE.mimeType, twoDeckPackage('1.0.0'));
    const { source } = await linkGoogleDriveFile(FILE, ctx);
    const verbs = deckNamed(state, 'Verbs');
    if (!verbs) throw new Error('no Verbs deck');
    // The row's own deck stays, so the file is still read; only the other deck was deleted.
    expect(source.deckId).not.toBe(verbs);
    deleteDeck(ctx, factory, verbs);

    drive.put(FILE.id, FILE.name, FILE.mimeType, twoDeckPackage('1.1.0'));
    await refreshSingleGoogleDriveFileSource(source, ctx);
    expect(source.version).toBe('1.1.0');
    expect(state.decks.has(verbs)).toBe(false);
    expect(source.warnings?.map((w) => w.code)).toContain('deck_deleted');

    await linkGoogleDriveFile(FILE, ctx);
    expect(state.decks.get(verbs)?.name).toBe('Verbs');
  });

  it('a folder scan leaves it deleted; linking the folder again brings it back', async () => {
    const state = createEmptyState();
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', 2000));
    let bytes = twoDeckPackage('1.0.0');
    let mtime = 1000;
    const file = (): ScannedLocalFileDescriptor => ({
      relativePath: 'two.flashpkg',
      name: 'two.flashpkg',
      kind: 'flashpkg',
      isInbox: false,
      size: bytes.byteLength,
      lastModified: mtime,
    });
    const adapter = {
      isSupported: () => true,
      pickFolder: async () => ({ id: 'folder-1', name: 'Cards' }),
      ensurePermission: async () => true,
      listFolderFiles: async () => [file()],
      readFileBytes: async () => bytes,
      writeFileText: async () => {},
      moveInboxFileToImported: async () => false,
    } as unknown as LocalFolderSourcesAdapter;
    const ctx = {
      platform: {
        storage: memoryStorage(),
        getLocalFolderSources: async () => adapter,
      } as unknown as PlatformServices,
      getState: () => state,
      getEventFactory: () => factory,
      emitEvents: (events: readonly KnownEvent[]) => {
        applyEvents(state, events);
      },
    };
    const { folder } = await linkAndScanLocalFolder(ctx);
    if (!folder) throw new Error('no folder');
    const verbs = deckNamed(state, 'Verbs');
    if (!verbs) throw new Error('no Verbs deck');
    deleteDeck(ctx, factory, verbs);

    bytes = twoDeckPackage('1.1.0');
    mtime = 2000;
    await scanSingleLocalFolder(folder, ctx);
    expect(state.decks.has(verbs)).toBe(false);
    expect(deckNamed(state, 'Nouns')).toBeDefined();

    await linkAndScanLocalFolder(ctx);
    expect(state.decks.get(verbs)?.name).toBe('Verbs');
  });
});
