import {
  applyEvents,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  encodeUtf8,
  type KnownEvent,
} from '@flash/core';
import type {
  LocalFolderSourcesAdapter,
  PickedFile,
  PlatformServices,
  ScannedLocalFileDescriptor,
} from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { importPickedCloudFile } from '../src/sources/cloudFileImport.ts';
import { readCloudTable } from '../src/sources/cloudFileSource.ts';
import {
  linkAndScanLocalFolder,
  scanSingleLocalFolder,
  type SourceRunContext,
} from '../src/sources/sourceRunner.ts';
import {
  CP1252_BYTES,
  SHIFT_JIS_BYTES,
  utf16Bytes,
  utf8BomBytes,
} from './helpers/text-encoding-fixtures.ts';

/** A linked folder of `files` (path -> bytes) that records what is written back. */
function folderContext(files: Map<string, Uint8Array>) {
  const written = new Map<string, string>();
  const adapter = {
    isSupported: () => true,
    pickFolder: async () => ({ id: 'folder-e', name: 'Decks' }),
    removeFolder: async () => {},
    ensurePermission: async () => true,
    listFolderFiles: async (): Promise<ScannedLocalFileDescriptor[]> =>
      [...files.keys()].map((relativePath) => ({
        relativePath,
        name: relativePath,
        kind: relativePath.endsWith('.tsv') ? 'tsv' : 'csv',
        isInbox: false,
        size: files.get(relativePath)?.byteLength ?? 0,
        lastModified: 1000,
      })),
    readFileBytes: async (_fid: string, relPath: string) => {
      const bytes = files.get(relPath);
      if (!bytes) throw new Error(`Unexpected file ${relPath}`);
      return bytes;
    },
    parseXlsxBytes: async () => [],
    readRelativeMedia: async () => null,
    writeFileText: async (_fid: string, relPath: string, text: string) => {
      written.set(relPath, text);
    },
    moveInboxFileToImported: async () => true,
  } as unknown as LocalFolderSourcesAdapter;
  const state = createEmptyState();
  const factory = createEventFactory('dev-e', 0, createHlcState('dev-e', 1000));
  const ctx: SourceRunContext = {
    platform: {
      storage: { putMedia: async () => {}, getKv: async () => undefined, setKv: async () => {} },
      getLocalFolderSources: async () => adapter,
    } as unknown as PlatformServices,
    getState: () => state,
    getEventFactory: () => factory,
    emitEvents: (events) => applyEvents(state, events),
  };
  return { ctx, state, written };
}

/** `text` in Shift_JIS: ASCII, and the two words these tests use. */
function shiftJis(text: string): Uint8Array {
  const kanji: Record<string, number[]> = {
    日: [0x93, 0xfa],
    本: [0x96, 0x7b],
    語: [0x8c, 0xea],
  };
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const mapped = code < 0x80 ? [code] : kanji[ch];
    if (!mapped) throw new Error(`no Shift_JIS fixture for ${ch}`);
    out.push(...mapped);
  }
  return new Uint8Array(out);
}

function noteWords(state: ReturnType<typeof createEmptyState>): string[] {
  return [...state.notes.values()].map((n) => n.fields['word'] ?? '').sort(compareCodeUnits);
}

describe('linked local folder CSV/TSV encodings (UIB-01)', () => {
  it('reads a UTF-16LE file and refuses Shift_JIS and cp1252 files by name', async () => {
    const files = new Map([
      ['unicode.tsv', utf16Bytes('Word\tMeaning\r\n日本語\tJapanese\r\n', 'le')],
      ['shiftjis.csv', SHIFT_JIS_BYTES],
      ['latin.csv', CP1252_BYTES],
    ]);
    const { ctx, state } = folderContext(files);
    const linked = await linkAndScanLocalFolder(ctx);
    if (!linked.folder) throw new Error('no folder');

    expect(noteWords(state)).toEqual(['日本語']);
    expect([...state.notes.values()].some((n) => JSON.stringify(n.fields).includes('�'))).toBe(
      false,
    );
    const encodingRows = linked.folder.warnings?.filter((w) => w.code === 'text_encoding');
    expect(encodingRows?.map((w) => w.file ?? '').sort(compareCodeUnits)).toEqual([
      'latin.csv',
      'shiftjis.csv',
    ]);
    for (const w of encodingRows ?? []) {
      expect(w.message).toContain(`"${w.file}"`);
      expect(w.message).toContain('CSV UTF-8');
    }
    // Not cached, so the next scan reads them again once they are saved as UTF-8.
    expect(Object.keys(linked.folder.files).sort(compareCodeUnits)).toEqual(['unicode.tsv']);
    files.set('shiftjis.csv', encodeUtf8('Word,Meaning\n日本語,Japan\n本,book\n'));
    await scanSingleLocalFolder(linked.folder, ctx);
    expect(noteWords(state)).toContain('本');
  });

  it('refuses a UTF-16 file without its byte order mark instead of reading NULs', async () => {
    const files = new Map([
      ['nobom.csv', utf16Bytes('Word,Meaning\r\ncat,neko\r\n', 'le').subarray(2)],
    ]);
    const { ctx, state } = folderContext(files);
    const linked = await linkAndScanLocalFolder(ctx);
    expect(state.notes.size).toBe(0);
    const refused = linked.folder?.warnings?.find((w) => w.code === 'text_encoding');
    expect(refused?.file).toBe('nobom.csv');
    expect(refused?.message).toContain('"nobom.csv"');
    expect(refused?.message).toContain('CSV UTF-8');
  });

  it('a linked UTF-8 file re-saved as Shift_JIS leaves its notes alone on rescan', async () => {
    const files = new Map([['words.csv', encodeUtf8('Word,Meaning\n日本語,Japanese\n本,book\n')]]);
    const { ctx, state, written } = folderContext(files);
    const linked = await linkAndScanLocalFolder(ctx);
    if (!linked.folder) throw new Error('no folder');
    const before = structuredClone([...state.notes.values()]);
    expect(before.map((n) => n.fields['word'] ?? '').sort(compareCodeUnits)).toEqual([
      '日本語',
      '本',
    ]);

    // Excel saves the same sheet, Card IDs and all, in the PC's legacy code page.
    expect(written.get('words.csv')).toMatch(/^Word,Meaning,Card ID\n日本語,Japanese,/);
    files.set('words.csv', shiftJis(written.get('words.csv') ?? ''));
    await scanSingleLocalFolder(linked.folder, ctx);

    expect([...state.notes.values()]).toEqual(before);
    expect([...state.notes.values()].some((n) => n.archived)).toBe(false);
    expect(linked.folder.warnings?.map((w) => w.code)).toContain('text_encoding');
  });

  it('keeps a UTF-8 byte order mark and CRLF line endings on Card ID write-back', async () => {
    const files = new Map([['korean.csv', utf8BomBytes('Word,Meaning\r\n사과,apple\r\n')]]);
    const { ctx, written } = folderContext(files);
    await linkAndScanLocalFolder(ctx);
    const text = written.get('korean.csv') ?? '';
    expect(text.startsWith('﻿Word,Meaning,Card ID\r\n사과,apple,')).toBe(true);
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('writes a plain LF UTF-8 file back without a byte order mark', async () => {
    const files = new Map([['plain.csv', encodeUtf8('Word,Meaning\n사과,apple\n')]]);
    const { ctx, written } = folderContext(files);
    await linkAndScanLocalFolder(ctx);
    const text = written.get('plain.csv') ?? '';
    expect(text.startsWith('Word,Meaning,Card ID\n')).toBe(true);
    expect(text).not.toContain('\r');
  });
});

describe('linked and picked cloud CSV/TSV encodings (UIB-01)', () => {
  const picked = (name: string, bytes: Uint8Array) =>
    ({ name, bytes, mime: 'text/csv' }) as unknown as PickedFile;

  it('a linked cloud file reads UTF-16 and refuses Shift_JIS with the file name', async () => {
    const platform = {} as PlatformServices;
    const grid = await readCloudTable(
      platform,
      picked('words.tsv', utf16Bytes('Word\tMeaning\n나무\ttree\n', 'be')),
    );
    expect(grid).toEqual([
      ['Word', 'Meaning'],
      ['나무', 'tree'],
    ]);
    await expect(readCloudTable(platform, picked('jp.csv', SHIFT_JIS_BYTES))).rejects.toThrow(
      /"jp\.csv": .*CSV UTF-8/,
    );
  });

  it('a picked OneDrive or Dropbox file refuses cp1252 before any deck is made', async () => {
    const state = createEmptyState();
    const createDeck = vi.fn(() => 'deck-1');
    const emitted: KnownEvent[] = [];
    const ctx = {
      platform: {} as PlatformServices,
      state,
      entitlement: { personalBuild: true, unlocked: false } as never,
      getEventFactory: () => createEventFactory('dev-c', 0, createHlcState('dev-c', 1)),
      emitEvents: (events: readonly KnownEvent[]) => emitted.push(...events),
      createDeck,
      noteTypeId: [...state.noteTypes.keys()][0] ?? '',
      language: 'fr',
    };
    await expect(
      importPickedCloudFile(picked('french.csv', CP1252_BYTES) as never, ctx, 'OneDrive'),
    ).rejects.toThrow(/"french\.csv": .*CSV UTF-8/);
    expect(createDeck).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);
  });
});
