import * as fc from 'fast-check';
import { gunzipSync, gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { encodeUtf8 } from '../src/ids.ts';
import {
  decodeEventsSegment,
  decodeEventsSegmentStream,
  decodeSyncSnapshot,
  decodeSyncSnapshotStream,
  encodeSyncSnapshot,
  SyncCodecError,
  type SyncByteStream,
} from '../src/sync/codec.ts';
import type { SyncSnapshot } from '../src/sync/types.ts';
import { decodeUtf8 } from '../src/utf8-decode.ts';

/** Built from code points: escapes for these are easy to lose in an edit. */
const BOM = String.fromCharCode(0xfeff);
const FFFD = String.fromCharCode(0xfffd);

/**
 * The decoders before #159's remainder, kept here as the reference: the whole file decompressed,
 * decoded to one string, then `JSON.parse`d (a snapshot) or split into lines (a segment).
 */
function oldSnapshot(gz: Uint8Array): unknown {
  return JSON.parse(decodeUtf8(gunzipSync(gz)));
}

function oldSegment(gz: Uint8Array): unknown[] {
  return decodeUtf8(gunzipSync(gz))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown);
}

/**
 * `bytes` as a stream cut every `step` bytes. `stats` counts the bytes pulled and says whether the
 * stream was closed before its end (the codec leaving the loop cancels a download).
 */
function steppedStream(
  bytes: Uint8Array,
  step: number,
): SyncByteStream & { stats: { pulled: number; closedEarly: boolean } } {
  const stats = { pulled: 0, closedEarly: false };
  async function* chunks(): AsyncGenerator<Uint8Array> {
    let at = 0;
    try {
      for (; at < bytes.byteLength; at += step) {
        const chunk = bytes.slice(at, at + step);
        stats.pulled += chunk.byteLength;
        yield chunk;
      }
    } finally {
      stats.closedEarly = at < bytes.byteLength;
    }
  }
  return Object.assign(chunks(), { stats });
}

function snapshotWith(state: Record<string, unknown>): SyncSnapshot {
  return {
    format_version: 1,
    snapshot_version: 1,
    collection_id: 'col-1',
    created_by: 'dev-a',
    created_at: 1,
    total_events: 3,
    watermarks: { 'dev-a': 3 },
    state: state as unknown as SyncSnapshot['state'],
  };
}

function event(seq: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `e${seq}`,
    device: 'dev-a',
    seq,
    hlc: `01936a4e2f10-${String(seq).padStart(4, '0')}-dev-a`,
    type: 'NoteUpserted',
    v: 1,
    ...extra,
  };
}

describe('snapshots parse as they decompress', () => {
  it('decode exactly as the old whole-string decode, for files it wrote (stored gzip, 1-byte reads)', async () => {
    const snapshot = snapshotWith({
      notes: { n1: { fields: { word: '한국어 😀', meaning: 'é\n"quoted"\\' } } },
      nums: [0, -0, 1.5e-7, 2 ** 60],
      ['__proto__']: { not: 'a prototype' },
    });
    expect(JSON.stringify(snapshot)).toContain('"__proto__":');
    // Level 0 keeps the decompressed chunks as small as the reads, so they split every token.
    const gz = gzipSync(encodeUtf8(JSON.stringify(snapshot)), { level: 0 });
    const expected = oldSnapshot(gz);
    expect(decodeSyncSnapshot(gz)).toStrictEqual(expected);
    for (const step of [1, 3, 7, 64]) {
      const decoded = await decodeSyncSnapshotStream(steppedStream(gz, step));
      expect(decoded).toStrictEqual(expected);
      expect(JSON.stringify(decoded)).toBe(JSON.stringify(expected));
    }
  });

  it('round-trips any state through encodeSyncSnapshot', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.string({ unit: 'binary', maxLength: 8 }), fc.jsonValue({ maxDepth: 3 })),
        fc.integer({ min: 1, max: 97 }),
        async (state, step) => {
          const gz = encodeSyncSnapshot(snapshotWith(state));
          const expected = oldSnapshot(gz);
          expect(decodeSyncSnapshot(gz)).toStrictEqual(expected);
          expect(await decodeSyncSnapshotStream(steppedStream(gz, step))).toStrictEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('refuses malformed JSON as soon as it decompresses, and stops the download', async () => {
    const noise = new Uint8Array(512 * 1024).fill(0x41);
    const raw = new Uint8Array(noise.byteLength + 16);
    raw.set(encodeUtf8('{"state":{"a":x'));
    raw.set(noise, 16);
    const gz = gzipSync(raw, { level: 0 });
    const stream = steppedStream(gz, 1024);
    const err = await decodeSyncSnapshotStream(stream).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncCodecError);
    expect((err as Error).message).toMatch(/^Invalid sync snapshot JSON: /);
    expect(stream.stats.closedEarly).toBe(true);
    expect(stream.stats.pulled).toBeLessThan(gz.byteLength / 4);
    expect(() => decodeSyncSnapshot(gz)).toThrow(/^Invalid sync snapshot JSON: /);
  });

  it('refuses a truncated snapshot, an empty one, and one missing its fields', async () => {
    const whole = encodeUtf8(JSON.stringify(snapshotWith({ a: 1 })));
    const truncated = gzipSync(whole.subarray(0, whole.byteLength - 1));
    const empty = gzipSync(new Uint8Array(0));
    const bare = gzipSync(encodeUtf8('{"state":{}}'));
    for (const gz of [truncated, empty]) {
      expect(() => decodeSyncSnapshot(gz)).toThrow(/^Invalid sync snapshot JSON: /);
      await expect(decodeSyncSnapshotStream(steppedStream(gz, 5))).rejects.toThrow(SyncCodecError);
    }
    expect(() => decodeSyncSnapshot(bare)).toThrow('Missing required fields in sync snapshot.');
    expect(() => decodeSyncSnapshot(gzipSync(encodeUtf8('[1]')))).toThrow(
      'Invalid sync snapshot object.',
    );
  });

  it('still applies the decompressed cap to valid JSON, and refuses a cut gzip after complete JSON', async () => {
    const snapshot = snapshotWith({ big: 'x'.repeat(64 * 1024) });
    const gz = encodeSyncSnapshot(snapshot);
    const limits = { maxUncompressedBytes: 32 * 1024 };
    expect(() => decodeSyncSnapshot(gz, limits)).toThrow(
      `Decompressed sync payload exceeds limit (${32 * 1024} bytes).`,
    );
    await expect(decodeSyncSnapshotStream(steppedStream(gz, 100), limits)).rejects.toThrow(
      'Decompressed sync payload exceeds limit',
    );
    // The JSON is complete long before the deflate stream is cut: the file is still refused.
    const padded = encodeUtf8(`${JSON.stringify(snapshotWith({ a: 1 }))}${' '.repeat(4096)}`);
    const cut = gzipSync(padded, { level: 0 }).slice(0, -20);
    expect(() => oldSnapshot(cut)).toThrow();
    expect(() => decodeSyncSnapshot(cut)).toThrow(SyncCodecError);
    await expect(decodeSyncSnapshotStream(steppedStream(cut, 9))).rejects.toThrow(SyncCodecError);
  });
});

describe('segments parse a line at a time as they decompress', () => {
  it('decode exactly as the old split-the-whole-string decode: CRLF, blank lines, BOM, invalid UTF-8', async () => {
    const lines = [
      `${BOM}${JSON.stringify(event(1, { word: '단어 😀' }))}`,
      '',
      `  ${JSON.stringify(event(2))}\r`,
      '\r',
      JSON.stringify(event(3, { x: 'MARK' })),
    ];
    // A stray continuation byte inside line 5's string becomes U+FFFD in both decoders.
    const [left = '', right = ''] = lines.join('\n').split('MARK');
    const head = encodeUtf8(left);
    const tail = encodeUtf8(right);
    const raw = new Uint8Array(head.byteLength + 1 + tail.byteLength);
    raw.set(head);
    raw[head.byteLength] = 0x80;
    raw.set(tail, head.byteLength + 1);
    const gz = gzipSync(raw, { level: 0 });
    const expected = oldSegment(gz);
    expect(expected).toHaveLength(3);
    expect((expected[2] as Record<string, unknown>)['x']).toBe(FFFD);
    expect(decodeEventsSegment(gz)).toStrictEqual(expected);
    for (const step of [1, 2, 5, 33]) {
      expect(await decodeEventsSegmentStream(steppedStream(gz, step))).toStrictEqual(expected);
    }
  });

  it('match the old decode for any events, line endings and read sizes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            word: fc.string({ unit: 'binary', maxLength: 30 }),
            eol: fc.constantFrom('\n', '\r\n', '\n\n', ' \n'),
          }),
          { maxLength: 30 },
        ),
        fc.integer({ min: 1, max: 61 }),
        async (rows, step) => {
          const text = rows
            .map((row, i) => JSON.stringify(event(i + 1, { word: row.word })) + row.eol)
            .join('');
          const gz = gzipSync(encodeUtf8(text), { level: 0 });
          const expected = oldSegment(gz);
          expect(decodeEventsSegment(gz)).toStrictEqual(expected);
          expect(await decodeEventsSegmentStream(steppedStream(gz, step))).toStrictEqual(expected);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('names the line of a malformed event, and stops the download there', async () => {
    const good = JSON.stringify(event(1));
    const text = `${good}\n${good.replace('"seq":1', '"seq":"1"')}\n${'x'.repeat(1024 * 1024)}`;
    const gz = gzipSync(encodeUtf8(text), { level: 0 });
    const stream = steppedStream(gz, 512);
    await expect(decodeEventsSegmentStream(stream)).rejects.toThrow(
      'Malformed event envelope on segment line 2.',
    );
    expect(stream.stats.closedEarly).toBe(true);
    expect(stream.stats.pulled).toBeLessThan(gz.byteLength / 4);
    expect(() => decodeEventsSegment(gzipSync(encodeUtf8(`${good}\r\n\r\n{bad`)))).toThrow(
      /^Invalid JSON on segment line 3: /,
    );
  });

  it('still applies the decompressed cap', async () => {
    const text = `${JSON.stringify(event(1))}\n`.repeat(2000);
    const gz = gzipSync(encodeUtf8(text));
    const limits = { maxUncompressedBytes: 16 * 1024 };
    expect(() => decodeEventsSegment(gz, limits)).toThrow(
      'Decompressed sync payload exceeds limit',
    );
    await expect(decodeEventsSegmentStream(steppedStream(gz, 50), limits)).rejects.toThrow(
      'Decompressed sync payload exceeds limit',
    );
  });
});
