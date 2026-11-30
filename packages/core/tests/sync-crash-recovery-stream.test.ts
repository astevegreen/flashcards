// #159 leftover: when a push finds its next segment already there (a crash after the upload,
// before head.json), runSync re-reads that segment to decide whether to adopt it. With a transport
// that has `readStream` (every web transport since #159), the re-read goes through the stream.
import { describe, expect, it } from 'vitest';
import { createEventFactory } from '../src/events/replay.ts';
import { createHlcState } from '../src/hlc.ts';
import {
  decodeDeviceHead,
  decodeEventsSegment,
  deviceHeadPath,
  deviceSegmentPath,
  encodeEventsSegment,
  encodeManifest,
  manifestPath,
  type SyncByteStream,
} from '../src/sync/codec.ts';
import { runSync } from '../src/sync/engine.ts';
import { createInitialSyncCursor } from '../src/sync/types.ts';
import { MemorySyncTransport } from './helpers/memory-sync-transport.ts';

/** {@link MemorySyncTransport} with `readStream`, handing each file out in 5-byte pieces. */
class StreamingTransport extends MemorySyncTransport {
  readonly streamLog: string[] = [];

  async readStream(path: string): Promise<SyncByteStream> {
    const bytes = await this.read(path);
    this.readLog.pop();
    this.streamLog.push(path);
    return {
      async *[Symbol.asyncIterator]() {
        for (let at = 0; at < bytes.byteLength; at += 5) yield bytes.subarray(at, at + 5);
      },
    };
  }
}

describe('crash recovery re-reads an existing segment through readStream', () => {
  it('adopts an identical orphan segment and skips a differing one, reading both as streams', async () => {
    const transport = new StreamingTransport();
    const t0 = Date.UTC(2026, 10, 28, 9);
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
    const ev1 = factory.create('PreferencesChanged', { preferences: { day_start_hour: 5 } }, t0);
    const ev2 = factory.create(
      'PreferencesChanged',
      { preferences: { pinyin_tone_colors: false } },
      t0 + 10,
    );
    await transport.write(
      manifestPath(),
      encodeManifest({
        collection_id: 'col-crash',
        format_version: 1,
        min_app_version: '0.2.0',
        created_at: t0,
      }),
    );
    const seg1 = deviceSegmentPath('dev-a', 1);
    await transport.write(seg1, encodeEventsSegment([ev1]), { ifAbsent: true });

    const res1 = await runSync({
      transport,
      deviceId: 'dev-a',
      cursor: createInitialSyncCursor('col-crash'),
      localOwnSeq: 1,
      nowMs: () => t0 + 100,
      getLocalEventsAfterSeq: async (after) => [ev1].filter((e) => e.seq > after),
    });
    expect(res1.status).toBe('ok');
    expect(res1.cursor.lastPushedSegment).toBe(1);
    expect(transport.streamLog).toContain(seg1);
    expect(transport.readLog).not.toContain(seg1);

    // A differing orphan at seg 2: compared through the stream, kept, and the push moves to seg 3.
    const seg2 = deviceSegmentPath('dev-a', 2);
    await transport.write(seg2, encodeEventsSegment([ev1]), { ifAbsent: true });
    const res2 = await runSync({
      transport,
      deviceId: 'dev-a',
      cursor: res1.cursor,
      localOwnSeq: 2,
      nowMs: () => t0 + 200,
      getLocalEventsAfterSeq: async (after) => [ev1, ev2].filter((e) => e.seq > after),
    });
    expect(res2.cursor.lastPushedSegment).toBe(3);
    expect(transport.streamLog).toContain(seg2);
    expect(transport.readLog).not.toContain(seg2);
    expect(decodeEventsSegment(await transport.read(seg2)).map((e) => e.id)).toEqual([ev1.id]);
    expect(decodeDeviceHead(await transport.read(deviceHeadPath('dev-a'))).last_segment).toBe(3);
  });
});
