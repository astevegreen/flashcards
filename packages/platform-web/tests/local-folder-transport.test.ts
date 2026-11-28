import { isSyncTransportError, SYNC_READ_CAPS, SyncReadTooLargeError } from '@flash/core';
import { describe, expect, it } from 'vitest';
import {
  LocalFolderSyncTransport,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemWritableLike,
  type FsPermissionState,
  type LocalSyncFile,
} from '../src/sync/local-folder-transport.ts';
import { describeSyncTransportContract } from './helpers/sync-transport-contract.ts';

class MockFileHandle implements FileSystemFileHandleLike {
  readonly kind = 'file' as const;
  readonly name: string;
  data: Uint8Array;
  lastModified: number;
  /** When set, `getFile().size` reports this instead of the real length. */
  reportedSize: number | undefined;
  arrayBufferCalls = 0;
  /** `stream()` chunk size; `0` leaves `stream()` out, like an old `File` shim. */
  streamChunk = 64 * 1024;
  /** Bytes `stream()` handed out, and whether the reader cancelled it. */
  streamPulled = 0;
  streamCancelled = false;

  constructor(name: string, data: Uint8Array = new Uint8Array(0)) {
    this.name = name;
    this.data = data;
    this.lastModified = Date.now();
  }

  async getFile(): Promise<LocalSyncFile> {
    const bytes = this.data;
    const onRead = () => {
      this.arrayBufferCalls++;
    };
    const file: LocalSyncFile = {
      size: this.reportedSize ?? bytes.byteLength,
      lastModified: this.lastModified,
      async arrayBuffer() {
        onRead();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return copy.buffer;
      },
    };
    if (this.streamChunk > 0) {
      const chunk = this.streamChunk;
      file.stream = () =>
        new ReadableStream<Uint8Array>({
          pull: (controller) => {
            if (this.streamPulled >= bytes.byteLength) {
              controller.close();
              return;
            }
            const end = Math.min(this.streamPulled + chunk, bytes.byteLength);
            controller.enqueue(bytes.slice(this.streamPulled, end));
            this.streamPulled = end;
          },
          cancel: () => {
            this.streamCancelled = true;
          },
        });
    }
    return file;
  }

  async createWritable(): Promise<FileSystemWritableLike> {
    let nextBytes = new Uint8Array(0);
    return {
      write: async (data: BufferSource | Blob | string) => {
        if (data instanceof Uint8Array) {
          nextBytes = new Uint8Array(data);
        } else if (ArrayBuffer.isView(data)) {
          nextBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        } else if (data instanceof ArrayBuffer) {
          nextBytes = new Uint8Array(data);
        } else if (typeof data === 'string') {
          nextBytes = new TextEncoder().encode(data);
        } else {
          nextBytes = new Uint8Array(await data.arrayBuffer());
        }
      },
      close: async () => {
        this.data = nextBytes;
        this.lastModified = Date.now();
      },
    };
  }
}

class MockDirectoryHandle implements FileSystemDirectoryHandleLike {
  readonly kind = 'directory' as const;
  readonly name: string;
  private readonly children = new Map<string, MockDirectoryHandle | MockFileHandle>();
  permission: FsPermissionState;

  constructor(name: string, permission: FsPermissionState = 'granted') {
    this.name = name;
    this.permission = permission;
  }

  async queryPermission(): Promise<FsPermissionState> {
    return this.permission;
  }

  async requestPermission(): Promise<FsPermissionState> {
    return this.permission;
  }

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandleLike> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== 'directory') {
        const err = new Error('TypeMismatch');
        err.name = 'TypeMismatchError';
        throw err;
      }
      return existing;
    }
    if (!options?.create) {
      const err = new Error('NotFound');
      err.name = 'NotFoundError';
      throw err;
    }
    const child = new MockDirectoryHandle(name, this.permission);
    this.children.set(name, child);
    return child;
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemFileHandleLike> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== 'file') {
        const err = new Error('TypeMismatch');
        err.name = 'TypeMismatchError';
        throw err;
      }
      return existing;
    }
    if (!options?.create) {
      const err = new Error('NotFound');
      err.name = 'NotFoundError';
      throw err;
    }
    const file = new MockFileHandle(name);
    this.children.set(name, file);
    return file;
  }

  async *entries(): AsyncIterable<
    [string, FileSystemFileHandleLike | FileSystemDirectoryHandleLike]
  > {
    for (const [k, v] of this.children.entries()) {
      yield [k, v];
    }
  }
}

describeSyncTransportContract(
  'LocalFolderSyncTransport (mock directory handle)',
  () => new LocalFolderSyncTransport(new MockDirectoryHandle('FlashcardsSync', 'granted')),
);

describe('LocalFolderSyncTransport unit tests', () => {
  it('writes nested paths, enforces ifAbsent, lists by prefix, and reads back binary payloads', async () => {
    const root = new MockDirectoryHandle('FlashcardsSync');
    const transport = new LocalFolderSyncTransport(root);

    const seg = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);
    await transport.write(
      'sync/v1/manifest.json',
      new TextEncoder().encode('{"format_version":1}'),
      {
        ifAbsent: true,
      },
    );
    await transport.write('sync/v1/devices/dev-pc/seg-000001.jsonl.gz', seg, { ifAbsent: true });
    await transport.write(
      'sync/v1/devices/dev-pc/head.json',
      new TextEncoder().encode('{"last_seq":1}'),
    );

    await expect(
      transport.write('sync/v1/devices/dev-pc/seg-000001.jsonl.gz', seg, { ifAbsent: true }),
    ).rejects.toSatisfy((err) => isSyncTransportError(err) && err.code === 'ALREADY_EXISTS');

    expect(Array.from(await transport.read('sync/v1/devices/dev-pc/seg-000001.jsonl.gz'))).toEqual(
      Array.from(seg),
    );

    const listedDevices = await transport.list('sync/v1/devices/');
    expect(listedDevices.map((f) => f.path)).toEqual([
      'sync/v1/devices/dev-pc/head.json',
      'sync/v1/devices/dev-pc/seg-000001.jsonl.gz',
    ]);

    await expect(transport.read('sync/v1/missing.json')).rejects.toSatisfy(
      (err) => isSyncTransportError(err) && err.code === 'NOT_FOUND',
    );
  });

  it('rejects path traversal and surfaces PERMISSION_DENIED when folder permission is not granted', async () => {
    const root = new MockDirectoryHandle('SyncRoot', 'granted');
    const transport = new LocalFolderSyncTransport(root);

    for (const badPath of [
      '../secret.json',
      'sync/../../evil',
      '/abs/path',
      'a\\b',
      'a\0b',
      'C:/x',
    ]) {
      await expect(transport.read(badPath)).rejects.toThrow();
      await expect(transport.write(badPath, new Uint8Array([1]))).rejects.toThrow();
    }

    root.permission = 'prompt';
    await expect(transport.list('sync/v1/')).rejects.toSatisfy(
      (err) => isSyncTransportError(err) && err.code === 'PERMISSION_DENIED',
    );
    await expect(transport.write('sync/v1/manifest.json', new Uint8Array([1]))).rejects.toSatisfy(
      (err) => isSyncTransportError(err) && err.code === 'PERMISSION_DENIED',
    );
  });
});

describe('LocalFolderSyncTransport read caps', () => {
  const SEGMENT = 'sync/v1/devices/dev-pc/seg-000001.jsonl.gz';

  async function setup(): Promise<{ transport: LocalFolderSyncTransport; file: MockFileHandle }> {
    const root = new MockDirectoryHandle('FlashcardsSync');
    const transport = new LocalFolderSyncTransport(root);
    await transport.write(SEGMENT, new Uint8Array([1, 2, 3]));
    const dir = await (
      await (
        await (await root.getDirectoryHandle('sync')).getDirectoryHandle('v1')
      ).getDirectoryHandle('devices')
    ).getDirectoryHandle('dev-pc');
    const file = (await dir.getFileHandle('seg-000001.jsonl.gz')) as MockFileHandle;
    return { transport, file };
  }

  it('refuses a file past its kind cap from its size, without reading it', async () => {
    const { transport, file } = await setup();
    file.reportedSize = SYNC_READ_CAPS.segment + 1;
    await expect(transport.read(SEGMENT)).rejects.toSatisfy(
      (err) =>
        err instanceof SyncReadTooLargeError &&
        err.kind === 'segment' &&
        err.path === SEGMENT &&
        err.message.includes(`${SYNC_READ_CAPS.segment + 1} >`),
    );
    expect(file.arrayBufferCalls).toBe(0);
  });

  it('reads a file at the cap, and refuses one that grew past it after the size check', async () => {
    const { transport, file } = await setup();
    file.reportedSize = SYNC_READ_CAPS.segment;
    expect(Array.from(await transport.read(SEGMENT))).toEqual([1, 2, 3]);

    file.reportedSize = 3;
    file.data = new Uint8Array(SYNC_READ_CAPS.segment + 1);
    await expect(transport.read(SEGMENT)).rejects.toBeInstanceOf(SyncReadTooLargeError);
  });
});

describe('LocalFolderSyncTransport readStream', () => {
  const SEGMENT = 'sync/v1/devices/dev-pc/seg-000001.jsonl.gz';

  async function setup(
    data: Uint8Array,
  ): Promise<{ transport: LocalFolderSyncTransport; file: MockFileHandle }> {
    const root = new MockDirectoryHandle('FlashcardsSync');
    const transport = new LocalFolderSyncTransport(root);
    await transport.write(SEGMENT, data);
    const dir = await (
      await (
        await (await root.getDirectoryHandle('sync')).getDirectoryHandle('v1')
      ).getDirectoryHandle('devices')
    ).getDirectoryHandle('dev-pc');
    const file = (await dir.getFileHandle('seg-000001.jsonl.gz')) as MockFileHandle;
    return { transport, file };
  }

  async function collect(stream: AsyncIterable<Uint8Array>): Promise<number[]> {
    const out: number[] = [];
    for await (const chunk of stream) for (const byte of chunk) out.push(byte);
    return out;
  }

  it('streams the file through File.stream() in chunks, never arrayBuffer()', async () => {
    const data = new Uint8Array(1000).map((_, i) => i & 0xff);
    const { transport, file } = await setup(data);
    file.streamChunk = 64;
    expect(await collect(await transport.readStream(SEGMENT))).toEqual(Array.from(data));
    expect(file.arrayBufferCalls).toBe(0);
    expect(file.streamPulled).toBe(1000);
  });

  it('reads a File without stream() whole, under the same cap', async () => {
    const { transport, file } = await setup(new Uint8Array([7, 8, 9]));
    file.streamChunk = 0;
    expect(await collect(await transport.readStream(SEGMENT))).toEqual([7, 8, 9]);
    file.reportedSize = 3;
    file.data = new Uint8Array(SYNC_READ_CAPS.segment + 1);
    await expect(collect(await transport.readStream(SEGMENT))).rejects.toBeInstanceOf(
      SyncReadTooLargeError,
    );
  });

  it('refuses a file past its kind cap from its size, before reading a byte', async () => {
    const { transport, file } = await setup(new Uint8Array([1]));
    file.reportedSize = SYNC_READ_CAPS.segment + 1;
    await expect(transport.readStream(SEGMENT)).rejects.toBeInstanceOf(SyncReadTooLargeError);
    expect(file.streamPulled).toBe(0);
    expect(file.arrayBufferCalls).toBe(0);
  });

  it('stops a file that grew past the cap after the size check, and cancels the read', async () => {
    const { transport, file } = await setup(
      new Uint8Array(SYNC_READ_CAPS.segment + 4 * 1024 * 1024),
    );
    file.reportedSize = 3;
    file.streamChunk = 1024 * 1024;
    await expect(collect(await transport.readStream(SEGMENT))).rejects.toSatisfy(
      (err) => err instanceof SyncReadTooLargeError && err.kind === 'segment',
    );
    expect(file.streamCancelled).toBe(true);
    expect(file.streamPulled).toBeLessThanOrEqual(SYNC_READ_CAPS.segment + 2 * 1024 * 1024);
  });

  it('maps a missing file to NOT_FOUND', async () => {
    const { transport } = await setup(new Uint8Array([1]));
    await expect(
      transport.readStream('sync/v1/devices/dev-pc/seg-000009.jsonl.gz'),
    ).rejects.toSatisfy((err) => isSyncTransportError(err) && err.code === 'NOT_FOUND');
  });
});
