// @vitest-environment happy-dom
import { createFreeTierEntitlement, type EntitlementState } from '@flash/core/license';
import {
  LICENSE_KV_KEY,
  STORE_ENTITLEMENT_KV_KEY,
  type Purchase,
  type Storage,
} from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';

// RL-2: Reset Local Device Data starts a fresh collection, but the paid unlock belongs to the
// learner, so it survives the reset (the licence key on web and desktop, the store unlock on
// Android and iOS), and the store is asked again afterwards, as at launch.

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

/** A purchase that unlocks while `key` holds a value, as the real adapters read their cache. */
function purchaseReading(storage: Storage, key: string, recheckStore?: () => Promise<void>) {
  const read = async (): Promise<EntitlementState> =>
    (await storage.getKv(key)) === undefined
      ? createFreeTierEntitlement()
      : { ...createFreeTierEntitlement(), unlocked: true, source: 'license_key' };
  const purchase = {
    isPersonalBuild: false,
    getEntitlement: read,
    ...(recheckStore
      ? {
          recheckStore: async () => {
            await recheckStore();
            return read();
          },
        }
      : {}),
  } as unknown as Purchase;
  return purchase;
}

describe.each([
  { name: 'licence key (web, desktop)', key: LICENSE_KV_KEY },
  { name: 'store unlock (Android, iOS)', key: STORE_ENTITLEMENT_KV_KEY },
])('Reset Local Device Data keeps the $name', ({ key }) => {
  it('is still unlocked after the reset, and the store is asked again', async () => {
    const storage = createMemoryStorage();
    const record = { unlocked: true, keyId: 'KEY-1', verifiedAt: 1 };
    storage.kv.set(key, record);
    storage.kv.set('some_collection_setting', true);
    const recheck = vi.fn(async () => {});
    const purchase = purchaseReading(storage, key, recheck);
    const m = await mountWithApp(null, {
      initialEvents: sampleEvents(),
      platform: createTestPlatform(storage, { getPurchase: async () => purchase }),
    });
    mounted = m;
    expect(m.app().entitlement.unlocked).toBe(true);
    const rechecksAtLaunch = recheck.mock.calls.length;

    await act(async () => {
      await m.app().resetLocalData();
    });
    await flush();

    expect(m.app().state.decks.size).toBe(0);
    expect(storage.kv.get(key)).toEqual(record);
    expect(storage.kv.has('some_collection_setting')).toBe(false);
    expect(m.app().entitlement.unlocked).toBe(true);
    expect(recheck).toHaveBeenCalledTimes(rechecksAtLaunch + 1);
  });
});

it('writes the unlock back before anything else, so a failure in the next write keeps it', async () => {
  const storage = createMemoryStorage();
  const record = { unlocked: true, keyId: 'KEY-1', verifiedAt: 1 };
  storage.kv.set(LICENSE_KV_KEY, record);
  const purchase = purchaseReading(storage, LICENSE_KV_KEY);
  const m = await mountWithApp(null, {
    initialEvents: sampleEvents(),
    platform: createTestPlatform(storage, { getPurchase: async () => purchase }),
  });
  mounted = m;
  // The write right after the write-back fails (storage full, the tab closing).
  storage.setDeviceMeta = async () => {
    expect(storage.kv.get(LICENSE_KV_KEY)).toEqual(record);
    throw new Error('QuotaExceededError');
  };
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () => {
    await m.app().resetLocalData();
  });
  await flush();
  expect(logged).toHaveBeenCalled();
  logged.mockRestore();
  expect(storage.kv.get(LICENSE_KV_KEY)).toEqual(record);
  expect(m.app().entitlement.unlocked).toBe(true);
});

it('a free learner stays free after a reset, with nothing written back', async () => {
  const storage = createMemoryStorage();
  const purchase = purchaseReading(storage, LICENSE_KV_KEY);
  const m = await mountWithApp(null, {
    initialEvents: sampleEvents(),
    platform: createTestPlatform(storage, { getPurchase: async () => purchase }),
  });
  mounted = m;
  await act(async () => {
    await m.app().resetLocalData();
  });
  await flush();
  expect(storage.kv.has(LICENSE_KV_KEY)).toBe(false);
  expect(storage.kv.has(STORE_ENTITLEMENT_KV_KEY)).toBe(false);
  expect(m.app().entitlement.unlocked).toBe(false);
});
