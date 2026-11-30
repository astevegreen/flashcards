// Fixtures for linked Google Drive file tests: the real Drive client over a fake Drive API, an
// in-memory collection, and a `.flashpkg` builder.
import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type KnownEvent,
} from '@flash/core';
import { exportFlashpkg } from '@flash/core/flashpkg';
import type { Auth, PlatformServices, Storage } from '@flash/platform';
import { vi } from 'vitest';
// Relative path: the real Drive client (no workspace export), driven by a fake Drive API.
import { WebGoogleSourcesClient } from '../../../platform-web/src/sources/google-sheets-docs.ts';

const enc = new TextEncoder();
export const CSV_MIME = 'text/csv';

export function memoryStorage(): Storage {
  const kv = new Map<string, unknown>();
  return {
    getKv: async <T = unknown>(k: string) => kv.get(k) as T | undefined,
    setKv: async (k: string, v: unknown) => {
      kv.set(k, structuredClone(v));
    },
    deleteKv: async (k: string) => {
      kv.delete(k);
    },
    putMedia: async () => undefined,
  } as unknown as Storage;
}

interface DriveFile {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  md5: string;
}

/** A tiny Drive v3 `files.get` (metadata + `alt=media`) with a per-file status override. */
class FakeDrive {
  readonly files = new Map<string, DriveFile>();
  readonly status = new Map<string, number>();
  private counter = 0;

  put(id: string, name: string, mimeType: string, body: string | Uint8Array): void {
    this.counter += 1;
    const bytes = typeof body === 'string' ? enc.encode(body) : body;
    this.files.set(id, { name, mimeType, bytes, md5: `md5-${this.counter}` });
  }

  readonly fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    const forced = this.status.get(id);
    if (forced) return new Response('denied', { status: forced });
    const file = this.files.get(id);
    if (!file) return new Response('missing', { status: 404 });
    if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array(file.bytes));
    return Response.json({
      id,
      name: file.name,
      mimeType: file.mimeType,
      size: String(file.bytes.byteLength),
      md5Checksum: file.md5,
      webViewLink: `https://drive.google.com/file/d/${id}/view`,
    });
  });

  downloads(): number {
    return this.fetch.mock.calls.filter(([u]) => String(u).includes('alt=media')).length;
  }
}

/** An empty collection with Google connected and one linkable file, `csv-1` (`vocab.csv`). */
export function setupDrive(options: { connected?: boolean; canParseXlsx?: boolean } = {}) {
  const drive = new FakeDrive();
  drive.put(
    'csv-1',
    'vocab.csv',
    CSV_MIME,
    'word,definition,topic\n나무,tree,nature\n강,river,nature\n',
  );
  let connected = options.connected !== false;
  const auth = {
    isConfigured: () => true,
    isConnected: async () => connected,
    getValidAccessToken: async () => 'tok',
  } as unknown as Auth;
  const client = new WebGoogleSourcesClient({
    auth,
    fetchImpl: drive.fetch,
    sleep: async () => {},
  });
  const state = createEmptyState();
  const factory = createEventFactory('dev-gd', 0, createHlcState('dev-gd', 1000));
  const emitted: KnownEvent[] = [];
  const platform = {
    storage: memoryStorage(),
    googleOAuthConfigured: true,
    getGoogleAuth: async () => auth,
    getGoogleSourcesClient: async () => client,
    getLocalFolderSources: async () => ({
      canParseXlsx: () => options.canParseXlsx !== false,
      parseXlsxBytes: async () => [
        ['word', 'definition'],
        ['달', 'moon'],
      ],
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
  };
  return {
    drive,
    ctx,
    state,
    emitted,
    setConnected: (v: boolean) => {
      connected = v;
    },
  };
}

/** A one-deck package, "Drive Pack", holding `words` as `[word, meaning]`. */
export function buildFlashpkg(version: string, words: Array<[string, string]>): Uint8Array {
  const st = createEmptyState();
  const factory = createEventFactory('pkg-author', 0, createHlcState('pkg-author', 1000));
  const deckId = 'drive-pkg-deck';
  applyEvents(st, [
    factory.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: 'Drive Pack',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: 1000,
      },
      1000,
    ),
    ...words.map(([word, meaning], idx) =>
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(deckId, word),
          deck_id: deckId,
          source_key: word,
          fields: { word, meaning },
          tags: [],
          provenance: { source: 'import', reviewed: true },
          created_order: idx,
        },
        1000 + idx,
      ),
    ),
  ]);
  return exportFlashpkg(st, { packageId: 'pkg:drive-pack', name: 'Drive Pack', version });
}
