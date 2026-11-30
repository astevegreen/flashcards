import {
  createEventFactory,
  createHlcState,
  decodeEventsSegmentStream,
  encodeEventsSegment,
  SYNC_READ_CAPS,
  SYNC_READ_CHUNK_BYTES,
  SyncReadTooLargeError,
  SyncTransportError,
} from '@flash/core';
import { describe, expect, it } from 'vitest';
import {
  ICloudDriveSyncTransport,
  type ICloudDocumentPlugin,
} from '../src/sync/icloud-transport.ts';

const SEGMENT = 'sync/v1/devices/dev-a/seg-000001.jsonl.gz';

type ChunkOpts = Parameters<NonNullable<ICloudDocumentPlugin['readFileChunk']>>[0];

/** A plugin over in-memory files whose `readFileChunk` refuses past `maxBytes` like iOS does. */
function chunkPlugin(files: Map<string, Uint8Array>) {
  const chunks: ChunkOpts[] = [];
  let wholeReads = 0;
  const plugin: ICloudDocumentPlugin = {
    listFiles: async () => [],
    readFile: async () => {
      wholeReads += 1;
      return new Uint8Array(0);
    },
    readFileChunk: async (opts) => {
      chunks.push(opts);
      const file = files.get(opts.path);
      if (!file) throw Object.assign(new Error('missing'), { code: 'NOT_FOUND' });
      if (opts.maxBytes !== undefined && file.byteLength > opts.maxBytes) {
        throw Object.assign(new Error('over'), { code: 'TOO_LARGE' });
      }
      return file.slice(opts.offset, opts.offset + opts.length);
    },
    writeFile: async () => {},
  };
  return { plugin, chunks, wholeReads: () => wholeReads };
}

async function concat(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of stream) parts.push(part);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

describe('ICloudDriveSyncTransport.readStream', () => {
  it('reads the file in chunks with the kind cap on each call, never whole', async () => {
    const file = new Uint8Array(SYNC_READ_CHUNK_BYTES + 3).map((_, i) => i % 251);
    const { plugin, chunks, wholeReads } = chunkPlugin(new Map([[SEGMENT, file]]));
    const transport = new ICloudDriveSyncTransport(plugin);

    expect(await concat(await transport.readStream(`/${SEGMENT}`))).toEqual(file);
    expect(chunks).toEqual([
      {
        path: SEGMENT,
        offset: 0,
        length: SYNC_READ_CHUNK_BYTES,
        maxBytes: SYNC_READ_CAPS.segment,
      },
      {
        path: SEGMENT,
        offset: SYNC_READ_CHUNK_BYTES,
        length: SYNC_READ_CHUNK_BYTES,
        maxBytes: SYNC_READ_CAPS.segment,
      },
    ]);
    expect(wholeReads()).toBe(0);
  });

  it('feeds the streaming segment decoder the same events as a whole read', async () => {
    const t0 = Date.UTC(2026, 10, 30, 9);
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
    const events = Array.from({ length: 50 }, (_, i) =>
      factory.create('PreferencesChanged', { preferences: { day_start_hour: i % 24 } }, t0 + i),
    );
    const { plugin } = chunkPlugin(new Map([[SEGMENT, encodeEventsSegment(events)]]));
    const decoded = await decodeEventsSegmentStream(
      await new ICloudDriveSyncTransport(plugin).readStream(SEGMENT),
    );
    expect(decoded).toEqual(events);
  });

  it('fails with SyncReadTooLargeError when the plugin refuses the file', async () => {
    const big = new Uint8Array(SYNC_READ_CAPS.segment + 1);
    const { plugin } = chunkPlugin(new Map([[SEGMENT, big]]));
    await expect(new ICloudDriveSyncTransport(plugin).readStream(SEGMENT)).rejects.toSatisfy(
      (err) => err instanceof SyncReadTooLargeError && err.kind === 'segment',
    );
  });

  it('fails a missing file at readStream with NOT_FOUND', async () => {
    const { plugin } = chunkPlugin(new Map());
    await expect(new ICloudDriveSyncTransport(plugin).readStream(SEGMENT)).rejects.toSatisfy(
      (err) => err instanceof SyncTransportError && err.code === 'NOT_FOUND',
    );
  });

  it('refuses an unsafe path before calling the plugin', async () => {
    const { plugin, chunks } = chunkPlugin(new Map());
    await expect(new ICloudDriveSyncTransport(plugin).readStream('sync/../../etc')).rejects.toThrow(
      'Unsafe',
    );
    expect(chunks).toEqual([]);
  });

  it.each([
    'sync/v1/manifest.json',
    'sync/v1/devices/dev-a/head.json',
    'media/ab/abc.png',
    'sync/v1/devices/a/b/seg-000001.jsonl.gz',
    'sync/v1/snapshots/nested/dev-a-1.json.gz',
  ])('refuses to stream %s in chunks, before calling the plugin', async (path) => {
    const { plugin, chunks } = chunkPlugin(new Map([[path, new Uint8Array([1])]]));
    await expect(new ICloudDriveSyncTransport(plugin).readStream(path)).rejects.toThrow(
      'write-once',
    );
    expect(chunks).toEqual([]);
  });

  it('streams a snapshot in chunks', async () => {
    const path = 'sync/v1/snapshots/dev-a-12.json.gz';
    const { plugin, chunks } = chunkPlugin(new Map([[path, new Uint8Array([5, 6])]]));
    expect([
      ...(await concat(await new ICloudDriveSyncTransport(plugin).readStream(path))),
    ]).toEqual([5, 6]);
    expect(chunks).toHaveLength(1);
  });

  it('reads the whole file once from a plugin without readFileChunk', async () => {
    const reads: Array<{ path: string; maxBytes?: number }> = [];
    const plugin: ICloudDocumentPlugin = {
      listFiles: async () => [],
      readFile: async (opts) => {
        reads.push(opts);
        return new Uint8Array([7, 8, 9]);
      },
      writeFile: async () => {},
    };
    const transport = new ICloudDriveSyncTransport(plugin);
    expect([...(await concat(await transport.readStream(SEGMENT)))]).toEqual([7, 8, 9]);
    expect(reads).toEqual([{ path: SEGMENT, maxBytes: SYNC_READ_CAPS.segment }]);
  });
});
