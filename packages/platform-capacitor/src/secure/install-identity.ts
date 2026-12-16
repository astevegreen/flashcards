/**
 * Tells a collection restored from a phone backup apart from the install that wrote it, and gives
 * the restored one its own device ID (W04).
 *
 * The app database is in the phone's backup (and in a device-to-device transfer); the Keychain /
 * Keystore store is not. A random install ID is kept in both, so a database that comes back without
 * its twin is a copy. The phone it came from may still be in use, and two phones writing under one
 * device ID lose each other's reviews (`moveToNewDevice`).
 *
 * Not detected: a backup taken before this build first ran, and an iOS backup restored onto the
 * same iPhone, which can bring its Keychain items back.
 */
import type { CapacitorSqliteStorage } from '../storage/sqlite-storage.ts';
import type { SecureStore } from './secure-store.ts';

/** The install ID's key, in the secure store and in the app database's KV. No secret. */
export const INSTALL_ID_KEY = 'install_id_v1';

/**
 * - `same`: this install wrote the database.
 * - `recorded`: no install ID was stored yet (a new install, or the first run of this build).
 * - `moved`: the database is a copy and now has its own device ID.
 * - `failed`: the check could not finish; the next launch tries again.
 */
export type InstallCheck = 'same' | 'recorded' | 'moved' | 'failed';

/**
 * Runs after `prepareSecureStorageAtLaunch` and before anything reads the device ID or the sync
 * cursor. Never throws, so a failing secure store can't keep the app from opening.
 */
export async function checkInstallAtLaunch(options: {
  /** The unwrapped SQLite storage. */
  database: CapacitorSqliteStorage;
  /** The native store itself, not the sign-in loss tracking around it. */
  secureStore: Pick<SecureStore, 'get' | 'set'>;
}): Promise<InstallCheck> {
  const { database, secureStore } = options;
  try {
    const [ours, stored] = await Promise.all([
      secureStore.get(INSTALL_ID_KEY),
      database.getKv<string>(INSTALL_ID_KEY),
    ]);
    if (stored !== undefined && stored === ours) return 'same';

    // The secure store first. If the database write then fails, the two differ, and the next launch
    // runs this again; the other way round, a secure store that can't be written would give the
    // phone another device ID at every launch.
    const installId = globalThis.crypto.randomUUID();
    await secureStore.set(INSTALL_ID_KEY, installId);
    if (stored === undefined || !(await moveDatabase(database, installId))) {
      await database.setKv(INSTALL_ID_KEY, installId);
      return 'recorded';
    }
    return 'moved';
  } catch (err) {
    console.warn('Could not check for a restored backup; the next launch tries again:', err);
    return 'failed';
  }
}

/** `false` when the database holds no device ID yet, so there is nothing to move. */
async function moveDatabase(database: CapacitorSqliteStorage, installId: string): Promise<boolean> {
  const [meta, cursor, { advanceClockPastOwnEvents, moveToNewDevice }] = await Promise.all([
    database.getDeviceMeta(),
    database.getSyncCursor(),
    import('@flash/core/sync'),
  ]);
  if (!meta) return false;
  // Events a killed session stored without the meta that counts them (D11) move too.
  const tail = await database.getDeviceEventsAfterSeq(meta.deviceId, meta.seq);
  // Random, unlike the first digits of a UUIDv7: two copies of one backup must not share an ID.
  const newDeviceId = `web-${globalThis.crypto.randomUUID().slice(0, 13)}`;
  const move = moveToNewDevice(
    meta.deviceId,
    advanceClockPastOwnEvents(meta, tail),
    cursor,
    newDeviceId,
  );
  await database.replaceDeviceId(meta.deviceId, {
    pushedSeq: move.pushedSeq,
    meta: { ...meta, ...move.clock, deviceId: newDeviceId },
    ...(move.cursor ? { cursor: move.cursor } : {}),
    kv: { [INSTALL_ID_KEY]: installId },
  });
  return true;
}
