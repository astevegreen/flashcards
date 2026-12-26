import * as fc from 'fast-check';
import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getTotalAppliedEventCount,
} from '../src/events/replay.ts';
import { serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveNoteId } from '../src/ids.ts';
import {
  decodeEventsSegment,
  decodeEventsSegmentStream,
  decodeSyncSnapshot,
  decodeSyncSnapshotStream,
  encodeEventsSegment,
  encodeSyncSnapshot,
  safeGunzip,
  safeGunzipStream,
  SyncCodecError,
  type SyncByteStream,
} from '../src/sync/codec.ts';
import { runSync } from '../src/sync/engine.ts';
import {
  createInitialSyncCursor,
  type SyncSnapshot,
  type SyncStoreTransport,
} from '../src/sync/types.ts';
import { MemorySyncTransport } from './helpers/memory-sync-transport.ts';

/** `bytes` cut at `cuts` (sorted, deduplicated offsets), as a stream that counts what was pulled. */
function chunkedStream(
  bytes: Uint8Array,
  cuts: readonly number[],
): SyncByteStream & { pulled: number; returned: boolean } {
  const offsets = [...new Set(cuts.map((c) => Math.min(c, bytes.byteLength)))].sort(
    (a, b) => a - b,
  );
  const state = { pulled: 0, returned: false };
  return {
    get pulled() {
      return state.pulled;
    },
    get returned() {
      return state.returned;
    },
    [Symbol.asyncIterator]() {
      let start = 0;
      let index = 0;
      return {
        async next(): Promise<IteratorResult<Uint8Array>> {
          if (start >= bytes.byteLength) return { done: true, value: undefined };
          const end =
            index < offsets.length ? (offsets[index++] ?? bytes.byteLength) : bytes.byteLength;
          const chunk = bytes.slice(start, Math.max(end, start));
          start = Math.max(end, start);
          state.pulled += chunk.byteLength;
          return { done: false, value: chunk };
        },
        async return(): Promise<IteratorResult<Uint8Array>> {
          state.returned = true;
          return { done: true, value: undefined };
        },
      };
    },
  };
}

/** Cut offsets every `step` bytes up to `length`. */
function every(step: number, length: number): number[] {
  const cuts: number[] = [];
  for (let at = step; at < length; at += step) cuts.push(at);
  return cuts;
}

/** A valid gzip of `size` pseudo-random bytes, so the gzip is about as large as its content. */
function noiseGzip(size: number): Uint8Array {
  const raw = new Uint8Array(size);
  let x = 0x9e3779b9;
  for (let i = 0; i < size; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    raw[i] = x & 0xff;
  }
  return gzipSync(raw, { level: 0 });
}

async function outcome<T>(run: () => T | Promise<T>): Promise<{ ok: T } | { err: string }> {
  try {
    return { ok: await run() };
  } catch (err) {
    expect(err).toBeInstanceOf(SyncCodecError);
    return { err: 'SyncCodecError' };
  }
}

const cutsArb = fc.array(fc.nat({ max: 70_000 }), { maxLength: 40 });

const eventArb = fc.record({
  word: fc.string({ unit: 'binary', maxLength: 40 }),
  meaning: fc.string({ unit: 'grapheme', maxLength: 40 }),
  extra: fc.option(fc.jsonValue({ maxDepth: 2 }), { nil: undefined }),
});

function eventsFrom(rows: ReadonlyArray<{ word: string; meaning: string; extra?: unknown }>) {
  const t0 = Date.UTC(2026, 10, 28);
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
  return rows.map((row, i) => {
    const ev = factory.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId('d1', `n${i}`),
        deck_id: 'd1',
        source_key: `n${i}`,
        fields: { word: row.word, meaning: row.meaning },
      },
      t0 + i,
    );
    // An unknown future field must survive both decoders verbatim.
    return (row.extra === undefined ? ev : { ...ev, future: row.extra }) as FlashEvent;
  });
}

describe('streamed sync decode matches the whole-file decode byte for byte', () => {
  it('safeGunzipStream returns the same bytes as safeGunzip for any chunking', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 60_000 }),
        fc.integer({ min: 0, max: 9 }),
        cutsArb,
        async (raw, level, cuts) => {
          const gz = gzipSync(raw, { level: level as 0 });
          const whole = safeGunzip(gz);
          const streamed = await safeGunzipStream(chunkedStream(gz, cuts));
          expect(streamed).toEqual(whole);
          expect(streamed).toEqual(raw);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('decodeEventsSegmentStream gives the same events as decodeEventsSegment', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(eventArb, { maxLength: 60 }), cutsArb, async (rows, cuts) => {
        const events = eventsFrom(rows);
        const segment = encodeEventsSegment(events);
        const whole = decodeEventsSegment(segment);
        const streamed = await decodeEventsSegmentStream(chunkedStream(segment, cuts));
        // Same JSON, key order included: replay sees exactly the same events.
        expect(JSON.stringify(streamed)).toBe(JSON.stringify(whole));
        expect(JSON.stringify(streamed)).toBe(JSON.stringify(events));
      }),
      { numRuns: 60 },
    );
  });

  it('decodeSyncSnapshotStream gives the same snapshot as decodeSyncSnapshot', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(eventArb, { maxLength: 40 }), cutsArb, async (rows, cuts) => {
        const events = eventsFrom(rows);
        const state = applyEvents(createEmptyState(), events);
        const snapshot: SyncSnapshot = {
          format_version: 1,
          snapshot_version: 1,
          collection_id: 'col-1',
          created_by: 'dev-a',
          created_at: 1,
          total_events: getTotalAppliedEventCount(state),
          watermarks: { 'dev-a': events.length },
          state: serializeCollectionState(state, { 'dev-a': events.length }),
        };
        const gz = encodeSyncSnapshot(snapshot);
        let size = -1;
        const streamed = await decodeSyncSnapshotStream(chunkedStream(gz, cuts), undefined, (n) => {
          size = n;
        });
        expect(JSON.stringify(streamed)).toBe(JSON.stringify(decodeSyncSnapshot(gz)));
        expect(size).toBe(gz.byteLength);
      }),
      { numRuns: 40 },
    );
  });

  it('refuses exactly the payloads the whole-file decode refuses (corrupt or truncated gzip)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(eventArb, { minLength: 1, maxLength: 10 }),
        fc.nat(),
        fc.nat({ max: 255 }),
        fc.boolean(),
        cutsArb,
        async (rows, at, byte, truncate, cuts) => {
          const segment = encodeEventsSegment(eventsFrom(rows));
          const index = at % segment.byteLength;
          const damaged = truncate ? segment.slice(0, index) : segment.slice();
          if (!truncate) damaged[index] = byte;
          const whole = await outcome(() => decodeEventsSegment(damaged));
          const streamed = await outcome(() =>
            decodeEventsSegmentStream(chunkedStream(damaged, cuts)),
          );
          expect(JSON.stringify(streamed)).toBe(JSON.stringify(whole));
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe('streamed decode enforces the codec caps while the file streams in', () => {
  it('refuses a payload past maxCompressedBytes before reading it all, and stops the stream', async () => {
    const max = 64 * 1024;
    const gz = noiseGzip(16 * max);
    const stream = chunkedStream(gz, every(4096, gz.byteLength));
    const err = await safeGunzipStream(stream, { maxCompressedBytes: max }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SyncCodecError);
    expect((err as Error).message).toBe(
      `Compressed sync payload exceeds limit (more than ${max} bytes).`,
    );
    expect(stream.pulled).toBeLessThanOrEqual(max + 4096);
    expect(stream.returned).toBe(true);
    // The whole-file decode refuses the same file, after holding all of it.
    expect(() => safeGunzip(gz, { maxCompressedBytes: max })).toThrow(SyncCodecError);
  });

  it('refuses a gzip bomb past maxUncompressedBytes and stops the stream', async () => {
    const bomb = gzipSync(new Uint8Array(16 * 1024 * 1024), { level: 9 });
    const stream = chunkedStream(bomb, every(64, bomb.byteLength));
    const err = await safeGunzipStream(stream, { maxUncompressedBytes: 1024 * 1024 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SyncCodecError);
    expect((err as Error).message).toBe(
      `Decompressed sync payload exceeds limit (${1024 * 1024} bytes).`,
    );
    expect(stream.returned).toBe(true);
    expect(stream.pulled).toBeLessThan(bomb.byteLength);
  });

  it('refuses an empty stream as an empty payload', async () => {
    const err = await safeGunzipStream(chunkedStream(new Uint8Array(0), [])).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SyncCodecError);
    expect((err as Error).message).toBe('Empty gzip payload.');
  });

  it('refuses a snapshot past its compressed cap mid-stream', async () => {
    const gz = noiseGzip(1024 * 1024);
    const stream = chunkedStream(gz, every(1024, gz.byteLength));
    const err = await decodeSyncSnapshotStream(stream, { maxCompressedBytes: 8 * 1024 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SyncCodecError);
    expect(stream.pulled).toBeLessThanOrEqual(9 * 1024);
    expect(stream.returned).toBe(true);
  });
});

/** {@link MemorySyncTransport} with `readStream`, cutting every file into `chunk`-byte pieces. */
class StreamingMemoryTransport extends MemorySyncTransport {
  readonly streamLog: string[] = [];
  private readonly chunk: number;

  constructor(chunk: number) {
    super();
    this.chunk = chunk;
  }

  async readStream(path: string): Promise<SyncByteStream> {
    const bytes = await this.read(path);
    this.readLog.pop();
    this.streamLog.push(path);
    const cuts: number[] = [];
    for (let at = this.chunk; at < bytes.byteLength; at += this.chunk) cuts.push(at);
    return chunkedStream(bytes, cuts);
  }
}

/** Device A pushes `eventsCount` events in 7-event segments, plus a snapshot, to `transport`. */
async function seedStore(transport: SyncStoreTransport, eventsCount: number): Promise<void> {
  const t0 = Date.UTC(2026, 10, 28, 9);
  const events = eventsFrom(
    Array.from({ length: eventsCount }, (_, i) => ({ word: `단어${i}`, meaning: `m${i}` })),
  );
  const state = applyEvents(createEmptyState(), events);
  await runSync({
    transport,
    deviceId: 'dev-a',
    cursor: createInitialSyncCursor(),
    localOwnSeq: events.length,
    currentTotalEvents: events.length,
    snapshotThreshold: 2,
    maxEventsPerSegment: 7,
    nowMs: () => t0,
    generateCollectionId: () => 'col-stream',
    getLocalEventsAfterSeq: async (after) => events.filter((e) => e.seq > after),
    buildSnapshotState: async () => ({
      state: serializeCollectionState(state, { 'dev-a': events.length }),
      totalEvents: getTotalAppliedEventCount(state),
      watermarks: { 'dev-a': events.length },
    }),
  });
}

describe('runSync gives the same result through readStream as through read', () => {
  it.each([
    ['segments', false],
    ['a snapshot', true],
  ])('when pulling %s', async (_label, canBootstrapFromSnapshot) => {
    for (const chunk of [1, 13, 4096]) {
      const whole = new MemorySyncTransport();
      const streamed = new StreamingMemoryTransport(chunk);
      // One seed copied into both, so event ids (UUIDv7) match.
      await seedStore(whole, 30);
      for (const [path, entry] of whole.files) streamed.files.set(path, { ...entry });
      const pull = (transport: SyncStoreTransport) =>
        runSync({
          transport,
          deviceId: 'dev-b',
          cursor: createInitialSyncCursor(),
          localOwnSeq: 0,
          canBootstrapFromSnapshot,
          nowMs: () => Date.UTC(2026, 10, 28, 10),
          getLocalEventsAfterSeq: async () => [],
        });
      const a = await pull(whole);
      const b = await pull(streamed);
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      if (canBootstrapFromSnapshot) {
        expect(b.hydratedSnapshot).toBeDefined();
        expect(streamed.streamLog.some((p) => p.includes('/snapshots/'))).toBe(true);
      } else {
        expect(b.pulledEvents).toHaveLength(30);
        expect(streamed.streamLog.filter((p) => p.endsWith('.jsonl.gz'))).toHaveLength(5);
      }
      // Heads and the manifest are still read whole.
      expect(streamed.readLog.some((p) => p.endsWith('/head.json'))).toBe(true);
      expect(streamed.streamLog.some((p) => p.endsWith('.json'))).toBe(false);
    }
  });
});
