import { gunzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/compare.ts';
import { applyEvents, createEmptyState, createEventFactory } from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveNoteId, encodeUtf8 } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import {
  decodeDeviceHead,
  decodeEventsSegment,
  deviceHeadPath,
  eventsSegmentLineBytes,
  SYNC_CODEC_LIMITS,
  SYNC_SEGMENT_TARGET_BYTES,
} from '../src/sync/codec.ts';
import { runSync, type SyncEngineOptions } from '../src/sync/engine.ts';
import { createInitialSyncCursor, type SyncCursorState } from '../src/sync/types.ts';
import { MemorySyncTransport } from './helpers/memory-sync-transport.ts';

// CS-01: segments were cut by event count only, so 2,000 large events made one segment past the
// readers' 25 MiB cap, and every other device's pull stopped at it for good.

const t0 = Date.UTC(2026, 11, 12, 9, 0, 0);

/** Deterministic text that gzip can't shrink much: random printable ASCII and Hangul. */
function noiseText(length: number, seed: number, hangul = true): string {
  let x = seed >>> 0 || 1;
  const units = new Uint16Array(length);
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const r = x >>> 8;
    // From `#` on, so no `"` or `\` that JSON would escape.
    units[i] = hangul && r % 4 === 0 ? 0xac00 + (r % 11172) : 0x23 + (r % 90);
  }
  const parts: string[] = [];
  for (let at = 0; at < length; at += 8192) {
    parts.push(String.fromCharCode(...units.subarray(at, at + 8192)));
  }
  return parts.join('');
}

/** `DeckCreated`, then one `NoteUpserted` per entry of `meaningChars`. */
function makeEvents(meanings: readonly string[]): FlashEvent[] {
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
  const events: FlashEvent[] = [
    factory.create(
      'DeckCreated',
      { deck_id: 'd1', name: 'K', note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, language: 'ko' },
      t0,
    ),
  ];
  meanings.forEach((meaning, i) => {
    events.push(
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId('d1', `n${i}`),
          deck_id: 'd1',
          source_key: `n${i}`,
          fields: { word: `w${i}`, meaning },
        },
        t0 + i + 1,
      ),
    );
  });
  return events;
}

function pushA(
  transport: MemorySyncTransport,
  cursor: SyncCursorState,
  local: readonly FlashEvent[],
  extra: Partial<SyncEngineOptions> = {},
) {
  return runSync({
    transport,
    deviceId: 'dev-a',
    cursor,
    localOwnSeq: local.length,
    nowMs: () => t0 + 1_000_000 + local.length,
    generateCollectionId: () => 'col-1',
    getLocalEventsAfterSeq: async (after) => local.filter((e) => e.seq > after),
    ...extra,
  });
}

function pullB(transport: MemorySyncTransport, cursor = createInitialSyncCursor()) {
  return runSync({
    transport,
    deviceId: 'dev-b',
    cursor,
    localOwnSeq: 0,
    nowMs: () => t0 + 9_000_000,
    getLocalEventsAfterSeq: async () => [],
  });
}

/** Every segment file of dev-a: its gzipped and JSONL sizes and its events. */
async function segmentsOfA(transport: MemorySyncTransport) {
  const files = (await transport.list('sync/v1/devices/dev-a/')).filter((f) =>
    f.path.endsWith('.jsonl.gz'),
  );
  return Promise.all(
    files.map(async (f) => {
      const data = await transport.read(f.path);
      return {
        path: f.path,
        gzBytes: data.byteLength,
        rawBytes: gunzipSync(data).byteLength,
        events: decodeEventsSegment(data),
      };
    }),
  );
}

describe('sync segments are capped by bytes (CS-01)', () => {
  it('counts segment bytes exactly as the encoder writes them', () => {
    const [deck, note] = makeEvents(['한국어 😀 \u{1F600} "quote" \\ \ud800 lone surrogate']);
    for (const ev of [deck, note]) {
      if (!ev) throw new Error('missing event');
      expect(eventsSegmentLineBytes(ev)).toBe(encodeUtf8(JSON.stringify(ev)).byteLength + 1);
    }
  });

  it('splits 2,000 events of about 18 KB under the cap, and device B pulls them all', async () => {
    const meanings = Array.from({ length: 2000 }, (_, i) => noiseText(12_000, i + 1));
    const events = makeEvents(meanings);
    const transport = new MemorySyncTransport();

    const pushed = await pushA(transport, createInitialSyncCursor(), events);
    expect(pushed.status).toBe('ok');
    expect(pushed.pushWarnings).toBeUndefined();
    expect(pushed.pushedEventCount).toBe(events.length);

    const segments = await segmentsOfA(transport);
    const totalRaw = segments.reduce((n, s) => n + s.rawBytes, 0);
    expect(totalRaw).toBeGreaterThan(SYNC_CODEC_LIMITS.maxUncompressedBytes); // the repro's size
    expect(segments.length).toBeGreaterThan(1);
    for (const s of segments) {
      expect(s.rawBytes).toBeLessThanOrEqual(SYNC_SEGMENT_TARGET_BYTES);
      expect(s.gzBytes).toBeLessThanOrEqual(SYNC_CODEC_LIMITS.maxCompressedBytes);
    }

    const pulled = await pullB(transport);
    expect(pulled.status).toBe('ok');
    expect(pulled.pullWarnings).toBeUndefined();
    expect(pulled.pulledEvents.map((e) => e.id)).toEqual(events.map((e) => e.id));
    expect(pulled.cursor.remoteWatermarks['dev-a']).toBe(events.length);
  }, 120_000);

  it('gives an event over the segment budget a segment of its own', async () => {
    const events = makeEvents(['a', 'b', noiseText(10_000, 7), 'c', 'd']);
    const transport = new MemorySyncTransport();
    const pushed = await pushA(transport, createInitialSyncCursor(), events, {
      maxSegmentBytes: 4_000,
    });
    expect(pushed.status).toBe('ok');
    const big = events[3];
    const head = decodeDeviceHead(await transport.read(deviceHeadPath('dev-a')));
    expect(head.segments?.map((s) => [s.from_seq, s.to_seq])).toEqual([
      [1, 3],
      [4, 4],
      [5, 6],
    ]);
    expect((await segmentsOfA(transport)).find((s) => s.events.length === 1)?.events[0]?.id).toBe(
      big?.id,
    );

    const pulled = await pullB(transport);
    expect(pulled.pulledEvents.map((e) => e.id)).toEqual(events.map((e) => e.id));
  });

  it('does not refold segments closed by size on every push', async () => {
    const meanings = Array.from({ length: 24 }, (_, i) => noiseText(600, i + 100, false));
    const events = makeEvents(meanings);
    const transport = new MemorySyncTransport();
    let cursor = createInitialSyncCursor();
    let written = 0;
    for (let n = 1; n <= events.length; n++) {
      const res = await pushA(transport, cursor, events.slice(0, n), {
        maxEventsPerSegment: 100,
        maxSegmentBytes: 2_000, // two of these events per segment
        maxUnpackedHeadSegments: 3,
      });
      expect(res.status).toBe('ok');
      // The first fold packs the single-event segments in pairs; after it, a push writes only
      // its own event (with the last unpaired one), not every segment closed by size again.
      expect(res.pushedSegments).toBeLessThanOrEqual(3);
      written += res.pushedSegments;
      cursor = res.cursor;
    }
    expect(written).toBeLessThanOrEqual(events.length + 4);
    const head = decodeDeviceHead(await transport.read(deviceHeadPath('dev-a')));
    expect(head.segments?.length).toBeLessThanOrEqual(events.length / 2 + 1);
    const pulled = await pullB(transport);
    expect(pulled.pulledEvents.map((e) => e.id)).toEqual(events.map((e) => e.id));
  });

  it.each([
    ['its JSON is over the 25 MiB read cap', () => 'x'.repeat(26 * 1024 * 1024)],
    ['it gzips to over the 10 MiB read cap', () => noiseText(15 * 1024 * 1024, 3, false)],
  ])(
    'pushes up to one event no reader could accept when %s, and reports it',
    async (_, big) => {
      const events = makeEvents(['before', big(), 'after']);
      const transport = new MemorySyncTransport();

      const first = await pushA(transport, createInitialSyncCursor(), events);
      expect(first.status).toBe('ok');
      expect(first.pushedEventCount).toBe(2);
      expect(first.cursor.lastPushedSeq).toBe(2);
      expect(first.pushWarnings).toHaveLength(1);
      expect(first.pushWarnings?.[0]).toContain(events[2]?.id);
      expect(first.pushWarnings?.[0]).toContain('more than other devices can read');
      for (const s of await segmentsOfA(transport)) {
        expect(s.events.map((e) => e.seq).every((seq) => seq <= 2)).toBe(true);
      }

      // The next run stops at the same event again and writes nothing new.
      const again = await pushA(transport, first.cursor, events);
      expect(again.pushedSegments).toBe(0);
      expect(again.pushWarnings?.[0]).toBe(first.pushWarnings?.[0]);

      // Other devices read everything before it, with no unreadable segment in the way.
      const pulled = await pullB(transport);
      expect(pulled.pullWarnings).toBeUndefined();
      expect(pulled.pulledEvents.map((e) => e.seq)).toEqual([1, 2]);
    },
    120_000,
  );

  it('writes no snapshot past a refused push, so bootstrapping and pulling devices agree', async () => {
    const events = makeEvents(['before', 'x'.repeat(26 * 1024 * 1024), 'after']);
    const local = applyEvents(createEmptyState(), events);
    const transport = new MemorySyncTransport();

    const pushed = await pushA(transport, createInitialSyncCursor(), events, {
      currentTotalEvents: events.length,
      snapshotThreshold: 1,
      buildSnapshotState: async () => ({
        state: serializeCollectionState(local, { 'dev-a': events.length }),
        totalEvents: events.length,
      }),
    });
    expect(pushed.pushWarnings).toHaveLength(1);
    expect(pushed.snapshotWritten).toBeUndefined();

    const device = (deviceId: string, canBootstrapFromSnapshot: boolean) =>
      runSync({
        transport,
        deviceId,
        cursor: createInitialSyncCursor(),
        localOwnSeq: 0,
        canBootstrapFromSnapshot,
        nowMs: () => t0 + 9_000_000,
        getLocalEventsAfterSeq: async () => [],
      });
    const bootstrapping = await device('dev-b', true);
    const pulling = await device('dev-c', false);

    const stateOf = (res: Awaited<ReturnType<typeof device>>) => {
      const base = res.hydratedSnapshot
        ? deserializeCollectionState(res.hydratedSnapshot.state)
        : createEmptyState();
      return applyEvents(base, res.pulledEvents);
    };
    const notesOf = (res: Awaited<ReturnType<typeof device>>) =>
      [...stateOf(res).notes.entries()]
        .sort(([a], [b]) => compareCodeUnits(a, b))
        .map(([, n]) => n.fields);
    expect(notesOf(bootstrapping)).toEqual(notesOf(pulling));
    expect(notesOf(pulling)).toEqual([{ word: 'w0', meaning: 'before' }]);
    expect(bootstrapping.cursor.remoteWatermarks['dev-a']).toBe(2);
    expect(pulling.cursor.remoteWatermarks['dev-a']).toBe(2);
  }, 120_000);
});
