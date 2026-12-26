import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareHlc, createHlcState, formatHlc, tickHlc, type HlcState } from '../src/hlc.ts';
import { clockLooksWrong, MAX_CLOCK_DRIFT_MS, parseHlc, receiveHlc } from '../src/hlc-merge.ts';
import {
  deriveCardId,
  deriveNoteId,
  encodeUtf8,
  FLASH_NAMESPACE_UUID,
  resetUuidv7StateForTesting,
  uuidv5,
  uuidv7,
} from '../src/ids.ts';

describe('UUIDv5 & UUIDv7 utilities', () => {
  it('generates RFC 4122 compliant deterministic UUIDv5', () => {
    // Known RFC 4122 DNS namespace + "www.example.com" vector (Section 4.3 / Errata)
    const DNS_NS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    const v5 = uuidv5(DNS_NS, 'www.example.com');
    expect(v5).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');

    const c1 = deriveCardId(
      deriveNoteId(FLASH_NAMESPACE_UUID, 'row-1'),
      'layout:vocab-ko:recognition',
      0,
    );
    const c2 = deriveCardId(
      deriveNoteId(FLASH_NAMESPACE_UUID, 'row-1'),
      'layout:vocab-ko:recognition',
      0,
    );
    const c3 = deriveCardId(
      deriveNoteId(FLASH_NAMESPACE_UUID, 'row-1'),
      'layout:vocab-ko:production',
      0,
    );
    expect(c1).toBe(c2);
    expect(c1).not.toBe(c3);
    expect(c1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('generates monotonic strictly increasing UUIDv7 even within the same millisecond or clock rollback', () => {
    resetUuidv7StateForTesting();
    const fixedRand = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const a = uuidv7(1_700_000_000_000, fixedRand);
    const b = uuidv7(1_700_000_000_000, fixedRand);
    const c = uuidv7(1_699_999_999_000, fixedRand); // backwards clock
    const d = uuidv7(1_700_000_000_005, fixedRand);

    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(b < c).toBe(true);
    expect(c < d).toBe(true);
  });
});

describe('Hybrid Logical Clock (HLC)', () => {
  it('ticks monotonically and merges remote HLCs cleanly across clock skew', () => {
    let devA = createHlcState('dev-a', 1000);
    const devB = createHlcState('dev-b', 5000); // B is 4 seconds ahead

    const t1 = tickHlc(devA, 1000);
    devA = t1.next;
    const t2 = tickHlc(devA, 1000);
    devA = t2.next;

    expect(compareHlc(t1.hlc, t2.hlc)).toBeLessThan(0);

    const tb = tickHlc(devB, 5000);

    // Dev A receives B's future HLC while A's wall clock is still 1000
    devA = receiveHlc(devA, tb.hlc, 1000);
    const t3 = tickHlc(devA, 1000);

    expect(compareHlc(tb.hlc, t3.hlc)).toBeLessThan(0);
    const parsed = parseHlc(t3.hlc);
    expect(parsed.wallMs).toBe(5000);
    expect(parsed.deviceId).toBe('dev-a');
  });

  it('caps the wall time adopted from a remote clock years ahead at now + 1 day (CS-06)', () => {
    const now = Date.UTC(2026, 11, 12);
    const fiveYears = 5 * 365 * 24 * 60 * 60 * 1000;
    const far = tickHlc(createHlcState('dev-far'), now + fiveYears).hlc;
    // A remote event inside the cap, which this device's later events must still follow.
    const near = tickHlc(createHlcState('dev-near'), now + 1000).hlc;

    let devA = tickHlc(createHlcState('dev-a', now), now).next;
    const before = devA;
    devA = receiveHlc(devA, near, now);
    devA = receiveHlc(devA, far, now);
    expect(devA.wallMs).toBe(now + MAX_CLOCK_DRIFT_MS);
    expect(devA.counter).toBe(1);
    expect(compareHlc(formatHlc(devA), formatHlc(before))).toBeGreaterThan(0);

    // Local events keep counting on the capped wall: strictly increasing by the logical counter,
    // after the remote event inside the cap, and never pulled out to the far-future wall.
    const t1 = tickHlc(devA, now + 5000);
    const t2 = tickHlc(t1.next, now + 6000);
    expect(parseHlc(t1.hlc)).toEqual({
      wallMs: now + MAX_CLOCK_DRIFT_MS,
      counter: 2,
      deviceId: 'dev-a',
    });
    expect(parseHlc(t2.hlc).counter).toBe(3);
    expect(compareHlc(near, t1.hlc)).toBeLessThan(0);
    expect(compareHlc(t1.hlc, t2.hlc)).toBeLessThan(0);
    // Receiving the same far clock again later only moves the cap with this device's own time
    // (the capped remote counts as counter 0 at the cap, so this device's next is counter 1).
    const later = receiveHlc(t2.next, far, now + 2 * MAX_CLOCK_DRIFT_MS);
    expect(later).toEqual({ wallMs: now + 3 * MAX_CLOCK_DRIFT_MS, counter: 1, deviceId: 'dev-a' });

    expect(clockLooksWrong(now, now + fiveYears)).toBe(true);
    expect(clockLooksWrong(now, now + MAX_CLOCK_DRIFT_MS)).toBe(false);
  });

  it("never caps this device's own HLC: the merge follows every HLC it already issued", () => {
    // The device's wall is already five years ahead (its clock was wrong, or a remote dragged it
    // there before the cap); a sync started from a stale copy while ratings kept ticking.
    const now = Date.UTC(2026, 11, 12);
    const farWall = now + 5 * 365 * 24 * 60 * 60 * 1000;
    const stale = { wallMs: farWall, counter: 3, deviceId: 'dev-a' };
    let live: HlcState = stale;
    const issued: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const t = tickHlc(live, now);
      issued.push(t.hlc);
      live = t.next;
    }
    // The sync runner's merge of its stale meta with the device's own live clock.
    const merged = formatHlc(receiveHlc(stale, formatHlc(live), now));
    for (const hlc of issued) expect(compareHlc(merged, hlc)).toBeGreaterThan(0);
    expect(parseHlc(merged)).toEqual({ wallMs: farWall, counter: 9, deviceId: 'dev-a' });
    // Its own events pulled back are not capped either.
    expect(receiveHlc(createHlcState('dev-a', now), issued[4] ?? '', now).wallMs).toBe(farWall);
  });

  it('never moves backwards and stays deterministic when capping (property)', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 44 }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 2 ** 44 }),
        fc.integer({ min: 0, max: 0xffff }),
        fc.integer({ min: 0, max: 2 ** 43 }),
        (localWall, localCounter, remoteWall, remoteCounter, now) => {
          const state = { wallMs: localWall, counter: localCounter, deviceId: 'a' };
          const remote = formatHlc({ wallMs: remoteWall, counter: remoteCounter, deviceId: 'b' });
          const next = receiveHlc(state, remote, now);
          expect(compareHlc(formatHlc(next), formatHlc(state))).toBeGreaterThan(0);
          expect(next.wallMs).toBeLessThanOrEqual(
            Math.max(localWall, now + MAX_CLOCK_DRIFT_MS) + 1,
          );
          expect(receiveHlc(state, remote, now)).toEqual(next);
          if (remoteWall <= now + MAX_CLOCK_DRIFT_MS) {
            expect(compareHlc(formatHlc(next), remote)).toBeGreaterThan(0);
          }
        },
      ),
    );
  });
});

describe('encodeUtf8', () => {
  it('matches TextEncoder on well-formed text and keeps the old bytes for lone surrogates', async () => {
    const encoder = new TextEncoder();
    await fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 64 }), (text) => {
        expect([...encodeUtf8(text)]).toEqual([...encoder.encode(text)]);
      }),
      { numRuns: 2000 },
    );
    // Ids hash these bytes, so a lone surrogate stays its own 3-byte sequence (not U+FFFD).
    const loneSurrogates = `${String.fromCharCode(0xd800)}a${String.fromCharCode(0xdc00)}`;
    expect([...encodeUtf8(loneSurrogates)]).toEqual([0xed, 0xa0, 0x80, 0x61, 0xed, 0xb0, 0x80]);
  });
});
