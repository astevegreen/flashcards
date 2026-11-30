import { describe, expect, it } from 'vitest';
import {
  openSyncChunkStream,
  SYNC_READ_CAPS,
  SYNC_READ_CHUNK_BYTES,
  SyncReadTooLargeError,
} from '../src/sync/read-caps.ts';

const SEGMENT = 'sync/v1/devices/dev-a/seg-000001.jsonl.gz';

/** A chunk reader over `file`, logging each (offset, length) it is asked for. */
function chunkReader(file: Uint8Array) {
  const calls: Array<[number, number]> = [];
  const read = async (offset: number, length: number) => {
    calls.push([offset, length]);
    return file.slice(offset, offset + length);
  };
  return { read, calls };
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<number[][]> {
  const out: number[][] = [];
  for await (const chunk of stream) out.push([...chunk]);
  return out;
}

describe('openSyncChunkStream', () => {
  it('reads a file in order, chunk by chunk, until a short chunk', async () => {
    const { read, calls } = chunkReader(new Uint8Array([1, 2, 3, 4, 5]));
    const stream = await openSyncChunkStream('Test', SEGMENT, read, 2);
    expect(calls).toEqual([[0, 2]]);
    expect(await collect(stream)).toEqual([[1, 2], [3, 4], [5]]);
    expect(calls).toEqual([
      [0, 2],
      [2, 2],
      [4, 2],
    ]);
  });

  it('ends on an empty chunk when the size is a multiple of the chunk', async () => {
    const { read, calls } = chunkReader(new Uint8Array([1, 2, 3, 4]));
    expect(await collect(await openSyncChunkStream('Test', SEGMENT, read, 2))).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(calls.at(-1)).toEqual([4, 2]);
  });

  it('yields nothing for an empty file', async () => {
    const { read } = chunkReader(new Uint8Array(0));
    expect(await collect(await openSyncChunkStream('Test', SEGMENT, read, 2))).toEqual([]);
  });

  it('asks for SYNC_READ_CHUNK_BYTES by default', async () => {
    const { read, calls } = chunkReader(new Uint8Array(3));
    await collect(await openSyncChunkStream('Test', SEGMENT, read));
    expect(calls).toEqual([[0, SYNC_READ_CHUNK_BYTES]]);
  });

  it('fails before resolving when the first read fails', async () => {
    const missing = new Error('not found');
    await expect(
      openSyncChunkStream('Test', SEGMENT, async () => {
        throw missing;
      }),
    ).rejects.toBe(missing);
  });

  it('fails the iteration once the bytes read pass the cap', async () => {
    const cap = SYNC_READ_CAPS.segment;
    const chunk = cap / 2;
    // A reader that never ends: past the cap it must stop asking.
    let asked = 0;
    const stream = await openSyncChunkStream(
      'Test',
      SEGMENT,
      async (_offset, length) => {
        asked += 1;
        return new Uint8Array(length);
      },
      chunk,
    );
    await expect(collect(stream)).rejects.toSatisfy(
      (err) => err instanceof SyncReadTooLargeError && err.kind === 'segment',
    );
    expect(asked).toBe(3);
  });

  it('refuses a first chunk already past the cap', async () => {
    const big = SYNC_READ_CAPS.snapshot + 1;
    const snapshot = 'sync/v1/snapshots/dev-a-3.json.gz';
    await expect(
      openSyncChunkStream('Test', snapshot, async () => new Uint8Array(big), big),
    ).rejects.toBeInstanceOf(SyncReadTooLargeError);
  });
});
