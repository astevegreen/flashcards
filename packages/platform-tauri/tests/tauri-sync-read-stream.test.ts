import { SYNC_READ_CAPS, SYNC_READ_CHUNK_BYTES, SyncReadTooLargeError } from '@flash/core';
import { ICloudDriveSyncTransport } from '@flash/platform-capacitor';
import { describe, expect, it } from 'vitest';
import {
  createTauriICloudDocumentPlugin,
  TauriFolderSyncTransport,
  type TauriFsBridge,
  type TauriInvoke,
} from '../src/index.ts';
import { readTauriFileChunk, type TauriReadHandle } from '../src/files/tauri-file-chunk.ts';

const SEGMENT = 'sync/v1/devices/dev-a/seg-000001.jsonl.gz';

async function concat(stream: AsyncIterable<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const part of stream) for (const byte of part) out.push(byte);
  return out;
}

/** A desktop fs bridge over in-memory files, with or without `readFileChunk`. */
function memoryBridge(files: Map<string, Uint8Array>, chunked: boolean) {
  const chunks: Array<[string, number, number, number | undefined]> = [];
  let wholeReads = 0;
  const tooLarge = (size: number) =>
    Object.assign(new Error('too large'), { code: 'TOO_LARGE', size });
  const bridge: TauriFsBridge = {
    pickDirectory: async () => null,
    listDirectoryFiles: async () => [],
    readFileBytes: async (absPath, maxBytes) => {
      wholeReads += 1;
      const file = files.get(absPath) ?? new Uint8Array(0);
      if (maxBytes !== undefined && file.byteLength > maxBytes) throw tooLarge(file.byteLength);
      return file;
    },
    writeFileBytes: async () => {},
    moveFile: async () => {},
  };
  if (chunked) {
    bridge.readFileChunk = async (absPath, offset, length, maxBytes) => {
      chunks.push([absPath, offset, length, maxBytes]);
      const file = files.get(absPath) ?? new Uint8Array(0);
      if (maxBytes !== undefined && file.byteLength > maxBytes) throw tooLarge(file.byteLength);
      return file.slice(offset, offset + length);
    };
  }
  return { bridge, chunks, wholeReads: () => wholeReads };
}

describe('TauriFolderSyncTransport.readStream', () => {
  it('reads through readFileChunk with the kind cap, never whole', async () => {
    const file = new Uint8Array(SYNC_READ_CHUNK_BYTES + 2).map((_, i) => i % 7);
    const { bridge, chunks, wholeReads } = memoryBridge(
      new Map([[`/root/${SEGMENT}`, file]]),
      true,
    );
    const stream = await new TauriFolderSyncTransport('/root/', bridge).readStream(SEGMENT);
    expect(await concat(stream)).toEqual([...file]);
    expect(chunks).toEqual([
      [`/root/${SEGMENT}`, 0, SYNC_READ_CHUNK_BYTES, SYNC_READ_CAPS.segment],
      [`/root/${SEGMENT}`, SYNC_READ_CHUNK_BYTES, SYNC_READ_CHUNK_BYTES, SYNC_READ_CAPS.segment],
    ]);
    expect(wholeReads()).toBe(0);
  });

  it('turns the bridge TOO_LARGE into SyncReadTooLargeError with the size', async () => {
    const size = SYNC_READ_CAPS.segment + 1;
    const { bridge } = memoryBridge(new Map([[`/root/${SEGMENT}`, new Uint8Array(size)]]), true);
    await expect(
      new TauriFolderSyncTransport('/root', bridge).readStream(SEGMENT),
    ).rejects.toSatisfy(
      (err) =>
        err instanceof SyncReadTooLargeError &&
        err.message.includes(`${size} > ${SYNC_READ_CAPS.segment}`),
    );
  });

  it('refuses an unsafe path before calling the bridge', async () => {
    const { bridge, chunks } = memoryBridge(new Map(), true);
    await expect(
      new TauriFolderSyncTransport('/root', bridge).readStream('../outside'),
    ).rejects.toThrow('Unsafe');
    expect(chunks).toEqual([]);
  });

  it.each(['sync/v1/manifest.json', 'sync/v1/devices/dev-a/head.json'])(
    'refuses to stream %s in chunks, before calling the bridge',
    async (path) => {
      const { bridge, chunks } = memoryBridge(
        new Map([[`/root/${path}`, new Uint8Array(1)]]),
        true,
      );
      await expect(new TauriFolderSyncTransport('/root', bridge).readStream(path)).rejects.toThrow(
        'write-once',
      );
      expect(chunks).toEqual([]);
    },
  );

  it('reads the whole file once from a bridge without readFileChunk', async () => {
    const { bridge, wholeReads } = memoryBridge(
      new Map([[`/root/${SEGMENT}`, new Uint8Array([1, 2])]]),
      false,
    );
    const stream = await new TauriFolderSyncTransport('/root', bridge).readStream(SEGMENT);
    expect(await concat(stream)).toEqual([1, 2]);
    expect(wholeReads()).toBe(1);
  });
});

/** A plugin-fs fake whose handle hands out at most `perRead` bytes per `read`. */
function fakeFs(file: Uint8Array, perRead: number) {
  const log: string[] = [];
  const open = async (path: string): Promise<TauriReadHandle> => {
    log.push(`open ${path}`);
    let pos = 0;
    return {
      seek: async (offset, whence) => {
        log.push(`seek ${offset} ${whence}`);
        pos = offset;
        return pos;
      },
      read: async (buffer) => {
        const n = Math.min(perRead, buffer.byteLength, file.byteLength - pos);
        if (n <= 0) return null;
        buffer.set(file.subarray(pos, pos + n));
        pos += n;
        return n;
      },
      close: async () => {
        log.push('close');
      },
    };
  };
  const stat = async () => ({ size: file.byteLength });
  return { deps: { open, stat }, log };
}

describe('readTauriFileChunk', () => {
  const file = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  it('seeks, fills the chunk over short reads and closes the file', async () => {
    const { deps, log } = fakeFs(file, 3);
    expect([...(await readTauriFileChunk(deps, '/f', 2, 5, 10))]).toEqual([2, 3, 4, 5, 6]);
    expect(log).toEqual(['open /f', 'seek 2 0', 'close']);
  });

  it('returns fewer bytes at the end of the file, and none past it', async () => {
    const { deps } = fakeFs(file, 4);
    expect([...(await readTauriFileChunk(deps, '/f', 8, 5))]).toEqual([8, 9]);
    expect((await readTauriFileChunk(deps, '/f', 10, 5)).byteLength).toBe(0);
  });

  it('does not seek for the first chunk', async () => {
    const { deps, log } = fakeFs(file, 10);
    expect([...(await readTauriFileChunk(deps, '/f', 0, 3))]).toEqual([0, 1, 2]);
    expect(log).toEqual(['open /f', 'close']);
  });

  it('refuses a file past maxBytes before opening it', async () => {
    const { deps, log } = fakeFs(file, 10);
    await expect(readTauriFileChunk(deps, '/f', 0, 3, 9)).rejects.toMatchObject({
      code: 'TOO_LARGE',
      size: 10,
    });
    expect(log).toEqual([]);
  });

  it('closes the file when a read fails', async () => {
    const { deps, log } = fakeFs(file, 10);
    const broken = {
      ...deps,
      open: async (path: string) => ({
        ...(await deps.open(path)),
        read: async () => {
          throw new Error('disk gone');
        },
      }),
    };
    await expect(readTauriFileChunk(broken, '/f', 0, 3)).rejects.toThrow('disk gone');
    expect(log).toEqual(['open /f', 'close']);
  });
});

describe('Tauri iCloud readStream', () => {
  it('reads through icloud_read_chunk with the kind cap', async () => {
    const file = new Uint8Array(SYNC_READ_CHUNK_BYTES + 1).fill(3);
    const calls: Array<{ cmd: string; args: unknown }> = [];
    const invoke = (async (cmd: string, args?: unknown) => {
      calls.push({ cmd, args });
      const { offset, length } = args as { offset: number; length: number };
      return file.slice(offset, offset + length).buffer;
    }) as TauriInvoke;
    const transport = new ICloudDriveSyncTransport(createTauriICloudDocumentPlugin(invoke));

    expect(await concat(await transport.readStream(SEGMENT))).toHaveLength(file.byteLength);
    const args = (offset: number) => ({
      path: SEGMENT,
      offset,
      length: SYNC_READ_CHUNK_BYTES,
      maxBytes: SYNC_READ_CAPS.segment,
    });
    expect(calls).toEqual([
      { cmd: 'icloud_read_chunk', args: args(0) },
      { cmd: 'icloud_read_chunk', args: args(SYNC_READ_CHUNK_BYTES) },
    ]);
  });

  it('maps the Rust TOO_LARGE error from icloud_read_chunk', async () => {
    const invoke = (async () => {
      throw { code: 'TOO_LARGE', message: 'over' };
    }) as TauriInvoke;
    const transport = new ICloudDriveSyncTransport(createTauriICloudDocumentPlugin(invoke));
    await expect(transport.readStream(SEGMENT)).rejects.toBeInstanceOf(SyncReadTooLargeError);
  });

  it('refuses to stream a head through icloud_read_chunk', async () => {
    const calls: string[] = [];
    const invoke = (async (cmd: string) => {
      calls.push(cmd);
      return new ArrayBuffer(0);
    }) as TauriInvoke;
    const transport = new ICloudDriveSyncTransport(createTauriICloudDocumentPlugin(invoke));
    await expect(transport.readStream('sync/v1/devices/dev-a/head.json')).rejects.toThrow(
      'write-once',
    );
    expect(calls).toEqual([]);
  });
});
