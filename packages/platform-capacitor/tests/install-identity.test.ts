import {
  applyEvents,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  createInitialSyncCursor,
  type FlashEvent,
} from '@flash/core';
import { runSync } from '@flash/core/sync';
import type { PlatformServices } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySyncTransport } from '../../core/tests/helpers/memory-sync-transport.ts';
import { checkInstallAtLaunch, INSTALL_ID_KEY } from '../src/secure/install-identity.ts';
import { CapacitorSqliteStorage } from '../src/storage/sqlite-storage.ts';
import { InMemorySqliteDriver } from './support/in-memory-sqlite-driver.ts';
import { sqlJsDriver, type SqlJsDriver } from './support/sql-js-driver.ts';

/** What the shell's plugins hand `bootCapacitorPlatform`; the other plugins stay as they are. */
const native = vi.hoisted(() => ({
  driver: undefined as unknown,
  secureStore: undefined as unknown,
}));
vi.mock('../src/native/plugins.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openCapacitorSqliteDriver: () => Promise.resolve(native.driver),
  createNativeSecureStorage: () => native.secureStore,
}));
const { bootCapacitorPlatform } = await import('../src/native/boot.ts');

const OLD = 'web-old';
const T0 = 1_765_000_000_000;

class FakeSecureStore {
  readonly values = new Map<string, string>();
  failGet = false;
  failSet = false;

  async get(key: string): Promise<string | null> {
    if (this.failGet) throw new Error('Keystore busy');
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    if (this.failSet) throw new Error('Keystore busy');
    this.values.set(key, value);
  }
}

interface Phone {
  driver: SqlJsDriver;
  database: CapacitorSqliteStorage;
  secureStore: FakeSecureStore;
}

async function phoneWith(bytes?: Uint8Array): Promise<Phone> {
  const driver = await sqlJsDriver(bytes);
  return {
    driver,
    database: new CapacitorSqliteStorage(driver),
    secureStore: new FakeSecureStore(),
  };
}

/** The app database on another phone, whose Keychain / Keystore store starts empty. */
const restoreBackup = (from: Phone) => phoneWith(from.driver.db.export());

async function study(phone: Phone, reviewIds: readonly string[]): Promise<void> {
  const meta = (await phone.database.getDeviceMeta()) ?? {
    deviceId: OLD,
    seq: 0,
    hlc: createHlcState(OLD, T0),
  };
  const factory = createEventFactory(meta.deviceId, meta.seq, meta.hlc);
  const events = reviewIds.map((id, i) =>
    factory.create(
      'ReviewRecorded',
      {
        review_id: id,
        card_id: `card-${id}`,
        rating: 3,
        reviewed_at: T0 + i,
        tz_offset: 0,
        duration_ms: 1,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: T0 + 1000,
      },
      T0 + i,
    ),
  );
  await phone.database.appendEventsWithMeta(events, {
    ...meta,
    seq: factory.getSeq(),
    hlc: factory.getHlc(),
  });
}

async function sync(phone: Phone, remote: MemorySyncTransport): Promise<void> {
  const meta = await phone.database.getDeviceMeta();
  if (!meta) throw new Error('no device meta');
  const result = await runSync({
    transport: remote,
    deviceId: meta.deviceId,
    cursor: (await phone.database.getSyncCursor()) ?? createInitialSyncCursor(),
    localOwnSeq: meta.seq,
    getLocalEventsAfterSeq: (after) => phone.database.getDeviceEventsAfterSeq(meta.deviceId, after),
  });
  await phone.database.appendEvents(result.pulledEvents);
  await phone.database.setSyncCursor(result.cursor);
}

const reviewsIn = (events: readonly FlashEvent[]) =>
  [...applyEvents(createEmptyState(), events).reviewsByCard.values()]
    .flat()
    .map((r) => r.review_id)
    .sort(compareCodeUnits);

describe('checkInstallAtLaunch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records an install ID once, and leaves the same phone alone', async () => {
    const phone = await phoneWith();
    expect(await checkInstallAtLaunch(phone)).toBe('recorded');
    expect(await phone.database.getKv(INSTALL_ID_KEY)).toBe(
      phone.secureStore.values.get(INSTALL_ID_KEY),
    );
    await study(phone, ['a']);
    expect(await checkInstallAtLaunch(phone)).toBe('same');
    expect((await phone.database.getDeviceMeta())?.deviceId).toBe(OLD);
  });

  it('keeps the device ID on the first run of this build over an existing collection', async () => {
    const phone = await phoneWith();
    await study(phone, ['a']);
    expect(await checkInstallAtLaunch(phone)).toBe('recorded');
    expect((await phone.database.getDeviceMeta())?.deviceId).toBe(OLD);
    expect(await checkInstallAtLaunch(phone)).toBe('same');
  });

  it('gives a restored phone its own ID, and both phones keep every review', async () => {
    const remote = new MemorySyncTransport();
    const original = await phoneWith();
    await checkInstallAtLaunch(original);
    await study(original, ['synced']);
    await sync(original, remote);
    await study(original, ['unsynced']);

    const restored = await restoreBackup(original);
    expect(await checkInstallAtLaunch(restored)).toBe('moved');
    const meta = await restored.database.getDeviceMeta();
    expect(meta?.deviceId).toMatch(/^web-[0-9a-f]{8}-[0-9a-f]{4}$/);
    expect(meta?.hlc.deviceId).toBe(meta?.deviceId);
    expect(meta?.seq).toBe(2);
    expect(await checkInstallAtLaunch(restored)).toBe('same');

    await study(original, ['on-original']);
    await study(restored, ['on-restored']);
    for (const phone of [original, restored, original, restored]) await sync(phone, remote);

    const all = ['on-original', 'on-restored', 'synced', 'unsynced'];
    expect(reviewsIn(await original.database.getAllEvents())).toEqual(all);
    expect(reviewsIn(await restored.database.getAllEvents())).toEqual(all);
  });

  it('moves events a killed session stored without their meta', async () => {
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    await study(phone, ['a']);
    const behind = await phone.database.getDeviceMeta();
    await study(phone, ['b']);
    if (behind) await phone.database.setDeviceMeta(behind);

    const restored = await restoreBackup(phone);
    expect(await checkInstallAtLaunch(restored)).toBe('moved');
    const meta = await restored.database.getDeviceMeta();
    expect(meta?.seq).toBe(2);
    const copies = await restored.database.getDeviceEventsAfterSeq(meta?.deviceId ?? '', 0);
    expect(copies.map((e) => e.seq)).toEqual([1, 2]);
    expect(await restored.database.getSyncCursor()).toBeUndefined();
  });

  it('a failed write leaves the old identity whole, and the next launch moves it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    await study(phone, ['a', 'b']);
    const restored = await restoreBackup(phone);
    restored.driver.db.run(
      `CREATE TRIGGER full BEFORE INSERT ON kv WHEN NEW.key = '${INSTALL_ID_KEY}'
       BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    expect(await checkInstallAtLaunch(restored)).toBe('failed');
    expect(warn).toHaveBeenCalled();
    expect((await restored.database.getDeviceMeta())?.deviceId).toBe(OLD);
    expect(await restored.database.getAllEvents()).toHaveLength(2);

    restored.driver.db.run('DROP TRIGGER full');
    expect(await checkInstallAtLaunch(restored)).toBe('moved');
    expect(await restored.database.getAllEvents()).toHaveLength(4);
  });

  it('a secure store that fails changes nothing and does not stop the launch', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    await study(phone, ['a']);
    const restored = await restoreBackup(phone);
    restored.secureStore.failSet = true;
    expect(await checkInstallAtLaunch(restored)).toBe('failed');
    restored.secureStore.failSet = false;
    restored.secureStore.failGet = true;
    expect(await checkInstallAtLaunch(restored)).toBe('failed');
    expect((await restored.database.getDeviceMeta())?.deviceId).toBe(OLD);
    expect(await restored.database.getAllEvents()).toHaveLength(1);
  });

  it('a copy without any event of its own moves with no insert to run', async () => {
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    await phone.database.setDeviceMeta({ deviceId: OLD, seq: 0, hlc: createHlcState(OLD, T0) });
    const restored = await restoreBackup(phone);
    const batch = vi.spyOn(restored.driver, 'executeBatch');
    expect(await checkInstallAtLaunch(restored)).toBe('moved');
    const sql = batch.mock.calls.flatMap(([statements]) => statements.map((s) => s.sql));
    expect(sql.filter((s) => s.includes('INTO events'))).toEqual([]);
    expect((await restored.database.getDeviceMeta())?.deviceId).not.toBe(OLD);
  });

  it('the app boots a restored copy under its new device ID', async () => {
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    await study(phone, ['a']);
    const restored = await restoreBackup(phone);
    native.driver = restored.driver;
    native.secureStore = restored.secureStore;

    const services = await bootCapacitorPlatform({
      base: {} as PlatformServices,
      isPersonalBuild: true,
    });
    const meta = await services.storage.getDeviceMeta();
    expect(meta?.deviceId).toMatch(/^web-/);
    expect(meta?.deviceId).not.toBe(OLD);
  });

  it('a backup with an install ID but no collection is only recorded', async () => {
    const phone = await phoneWith();
    await checkInstallAtLaunch(phone);
    const restored = await restoreBackup(phone);
    expect(await checkInstallAtLaunch(restored)).toBe('recorded');
    expect(await restored.database.getDeviceMeta()).toBeUndefined();
    expect(await checkInstallAtLaunch(restored)).toBe('same');
  });

  it('the in-memory driver copies events as SQLite does', async () => {
    const database = new CapacitorSqliteStorage(new InMemorySqliteDriver());
    const secureStore = new FakeSecureStore();
    await checkInstallAtLaunch({ database, secureStore });
    const phone = { driver: undefined as never, database, secureStore };
    await study(phone, ['a', 'b']);
    secureStore.values.clear();
    expect(await checkInstallAtLaunch({ database, secureStore })).toBe('moved');
    const meta = await database.getDeviceMeta();
    const copies = await database.getDeviceEventsAfterSeq(meta?.deviceId ?? '', 0);
    expect(copies.map((e) => e.seq)).toEqual([1, 2]);
    expect(new Set((await database.getAllEvents()).map((e) => e.id)).size).toBe(4);
  });
});
