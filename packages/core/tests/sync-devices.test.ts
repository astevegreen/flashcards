import { createEventFactory, createHlcState, SyncTransportError } from '@flash/core';
import {
  createInitialSyncCursor,
  decodeDeviceHead,
  encodeDeviceHead,
  runSync,
  type SyncStoreTransport,
} from '@flash/core/sync';
import { describe, expect, it } from 'vitest';

function createMemoryStore(): SyncStoreTransport {
  const files = new Map<string, Uint8Array>();
  return {
    list: async (prefix) =>
      [...files.entries()]
        .filter(([p]) => p.startsWith(prefix))
        .map(([path, bytes]) => ({ path, size: bytes.byteLength })),
    read: async (path) => {
      const data = files.get(path);
      if (!data) throw new SyncTransportError('NOT_FOUND', `Missing: ${path}`);
      return data;
    },
    write: async (path, data, opts) => {
      if (opts?.ifAbsent && files.has(path)) {
        throw new SyncTransportError('ALREADY_EXISTS', `Exists: ${path}`);
      }
      files.set(path, new Uint8Array(data));
    },
  };
}

describe('synced devices metadata', () => {
  it('round-trips optional device_name in DeviceHead codec and ignores missing device_name', () => {
    const withName = encodeDeviceHead({
      device_id: 'dev-1',
      device_name: 'Pixel 9 Pro',
      last_segment: 1,
      last_seq: 4,
      updated_at: 1000,
    });
    expect(decodeDeviceHead(withName).device_name).toBe('Pixel 9 Pro');

    const legacy = encodeDeviceHead({
      device_id: 'dev-2',
      last_segment: 1,
      last_seq: 2,
      updated_at: 900,
    });
    expect(decodeDeviceHead(legacy).device_name).toBeUndefined();
  });

  it('records synced devices across two devices in cursor.knownDevices', async () => {
    const transport = createMemoryStore();
    const t0 = Date.UTC(2026, 11, 13, 10, 0, 0);
    const fbA = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
    const evA = fbA.create(
      'DeckCreated',
      {
        deck_id: 'deck-1',
        name: 'Korean',
        note_type_id: 'preset:vocab-ko',
        language: 'ko',
      },
      t0,
    );

    const resA = await runSync({
      transport,
      deviceId: 'dev-a',
      deviceName: 'Android',
      cursor: createInitialSyncCursor(),
      localOwnSeq: 1,
      getLocalEventsAfterSeq: async (after) => (after < 1 ? [evA] : []),
      nowMs: () => t0 + 100,
    });
    expect(resA.cursor.knownDevices).toEqual([
      { deviceId: 'dev-a', deviceName: 'Android', lastSyncedAt: t0 + 100, lastSeq: 1 },
    ]);

    const fbB = createEventFactory('dev-b', 0, createHlcState('dev-b', t0 + 200));
    const evB = fbB.create('PreferencesChanged', { preferences: { day_start_hour: 5 } }, t0 + 200);

    const resB = await runSync({
      transport,
      deviceId: 'dev-b',
      deviceName: 'Windows',
      cursor: createInitialSyncCursor(),
      localOwnSeq: 1,
      getLocalEventsAfterSeq: async (after) => (after < 1 ? [evB] : []),
      nowMs: () => t0 + 300,
    });
    expect(resB.cursor.knownDevices).toEqual([
      { deviceId: 'dev-b', deviceName: 'Windows', lastSyncedAt: t0 + 300, lastSeq: 1 },
      { deviceId: 'dev-a', deviceName: 'Android', lastSyncedAt: t0 + 100, lastSeq: 1 },
    ]);
  });
});
