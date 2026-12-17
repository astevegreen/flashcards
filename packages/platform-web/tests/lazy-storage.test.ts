import 'fake-indexeddb/auto';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  createInitialSyncCursor,
  serializeCollectionState,
  type FlashEvent,
  type UnknownEvent,
} from '@flash/core';
import type { Storage } from '@flash/platform';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DexieStorage } from '../src/storage/dexie-storage.ts';
import { LazyWebStorage, STORAGE_OPEN_TIMEOUT } from '../src/storage/lazy-storage.ts';
import { COLLECTION_IDB_VERSION } from '../src/storage/rows.ts';

const createdDbs: string[] = [];
let count = 0;
const freshSlug = (tag: string) => {
  const slug = `lazy-${tag}-${++count}-${Math.random().toString(36).slice(2, 7)}`;
  createdDbs.push(`flashcards-db-${slug}`);
  return slug;
};

afterEach(async () => {
  while (createdDbs.length > 0) {
    const name = createdDbs.pop();
    if (name) await Dexie.delete(name);
  }
});

/** A Dexie chunk held back until `release`, so every read before it goes to the boot reader. */
function heldDexie() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let loads = 0;
  return {
    release: () => release(),
    get loaded() {
      return loads;
    },
    loadDexie: async () => {
      await gate;
      loads++;
      return import('../src/storage/dexie-storage.ts');
    },
  };
}

/** `indexedDB` without `databases()`, as in browsers that can't list databases. */
function withoutDatabases(idb: IDBFactory): IDBFactory {
  return {
    open: (name: string, version?: number) => idb.open(name, version),
    deleteDatabase: (name: string) => idb.deleteDatabase(name),
    cmp: (a: unknown, b: unknown) => idb.cmp(a, b),
  } as IDBFactory;
}

async function dbNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name ?? '');
}

/** Every read boot makes before first paint (and the cold-start ones after it). */
async function bootReads(s: Storage, devices: string[], afters: number[]) {
  const out: Record<string, unknown> = {
    syncConfig: await s.getSyncConfig(),
    syncCursor: await s.getSyncCursor(),
    meta: await s.getDeviceMeta(),
    snapshot: await s.getLocalSnapshot(),
    all: await s.getAllEvents(),
    maxLocalSeq: await s.getMaxLocalSeq(),
  };
  for (const device of devices) {
    for (const after of afters) {
      out[`dev:${device}:${after}`] = await s.getDeviceEventsAfterSeq(device, after);
    }
  }
  for (const after of afters) out[`local:${after}`] = await s.getEventsAfterLocalSeq(after);
  return out;
}

/** A collection with two devices, an unknown event with an extra envelope field, kv and snapshot. */
async function seedCollection(slug: string): Promise<void> {
  const storage = new DexieStorage(slug);
  const fA = createEventFactory('dev-a', 0, createHlcState('dev-a', 1_750_000_000_000));
  const fB = createEventFactory('dev-b', 0, createHlcState('dev-b', 1_750_000_000_000));
  const a = [1, 2, 3, 4].map((i) =>
    fA.create('PreferencesChanged', { preferences: { day_start_hour: i } }, 1_750_000_000_000 + i),
  );
  const future: UnknownEvent & { future_flag: string } = {
    id: fB.create('PreferencesChanged', { preferences: {} }, 1_750_000_000_050).id,
    device: 'dev-b',
    seq: 1,
    hlc: '019500000000-0001-dev-b',
    type: 'FutureEvent',
    v: 2,
    payload: { hello: 'world' },
    future_flag: 'keep-me',
  };
  // Out of seq order across appends, so the [device+seq] sort and local_seq order differ.
  await storage.appendEvents([a[2] as FlashEvent, future, a[0] as FlashEvent]);
  await storage.appendEvents([a[1] as FlashEvent, a[3] as FlashEvent, a[0] as FlashEvent]);
  const hlc = createHlcState('dev-a', 1_750_000_000_004);
  await storage.setDeviceMeta({ deviceId: 'dev-a', seq: 2, hlc, seeded: true });
  await storage.setSyncCursor({ ...createInitialSyncCursor('col-1'), lastPushedSeq: 2 });
  await storage.setSyncConfig({ provider: 'google_drive', connectedAt: 12345 });
  const snapshot = serializeCollectionState(applyEvents(createEmptyState(), a.slice(0, 2)), {
    'dev-a': 2,
  });
  await storage.setLocalSnapshot({ snapshot, localSeq: 2, savedAt: 9999 });
  storage.close();
}

describe('LazyWebStorage boot reads (plain IndexedDB) match DexieStorage', () => {
  it('answers every boot read as Dexie does, without loading Dexie', async () => {
    const slug = freshSlug('parity');
    await seedCollection(slug);

    const dexie = new DexieStorage(slug);
    const expected = await bootReads(dexie, ['dev-a', 'dev-b', 'dev-x'], [0, 1, 2, 3, 99]);
    dexie.close();

    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    const actual = await bootReads(lazy, ['dev-a', 'dev-b', 'dev-x'], [0, 1, 2, 3, 99]);
    expect(held.loaded).toBe(0);
    expect(actual).toEqual(expected);
    expect((actual['dev:dev-b:0'] as { future_flag?: string }[])[0]?.future_flag).toBe('keep-me');
    expect((actual['dev:dev-a:1'] as FlashEvent[]).map((e) => e.seq)).toEqual([2, 3, 4]);

    // Once Dexie is up it answers, the same again.
    held.release();
    await lazy.setKv('unrelated', 1);
    expect(held.loaded).toBe(1);
    expect(await bootReads(lazy, ['dev-a', 'dev-b', 'dev-x'], [0, 1, 2, 3, 99])).toEqual(expected);
    lazy.close();
  });

  it('falls back to the event log for the max local seq when the counter row is missing', async () => {
    const slug = freshSlug('no-counter');
    await seedCollection(slug);
    const raw = await new Dexie(`flashcards-db-${slug}`).open();
    await raw.table('kv').delete('__local_seq_counter');
    raw.close();

    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    expect(await lazy.getMaxLocalSeq()).toBe(5);
    expect(held.loaded).toBe(0);
    held.release();
    lazy.close();
  });

  it('reads Dexie’s IndexedDB version as the one the reader accepts', async () => {
    const slug = freshSlug('version');
    const storage = new DexieStorage(slug);
    await storage.setKv('k', 1);
    storage.close();
    const raw = await new Dexie(`flashcards-db-${slug}`).open();
    expect(raw.backendDB().version).toBe(COLLECTION_IDB_VERSION);
    raw.close();
  });
});

describe('fresh install: the boot reader creates nothing', () => {
  for (const [label, idb] of [
    ['with indexedDB.databases()', () => indexedDB],
    ['without it (open, then abort the upgrade)', () => withoutDatabases(indexedDB)],
  ] as const) {
    it(`answers every boot read empty and leaves no database, ${label}`, async () => {
      const slug = freshSlug('fresh');
      const held = heldDexie();
      const lazy = new LazyWebStorage(slug, { idb: idb(), loadDexie: held.loadDexie });
      expect(await bootReads(lazy, ['device-a'], [0])).toEqual({
        syncConfig: undefined,
        syncCursor: undefined,
        meta: undefined,
        snapshot: undefined,
        all: [],
        maxLocalSeq: 0,
        'dev:device-a:0': [],
        'local:0': { events: [], maxLocalSeq: 0 },
      });
      expect(held.loaded).toBe(0);
      expect(await dbNames()).not.toContain(lazy.dbName);

      // The first write goes through Dexie, which creates the database at its own version.
      held.release();
      const hlc = createHlcState('device-a', 1);
      await lazy.setDeviceMeta({ deviceId: 'device-a', seq: 0, hlc });
      expect(await lazy.getDeviceMeta()).toEqual({ deviceId: 'device-a', seq: 0, hlc });
      lazy.close();
      const raw = await new Dexie(lazy.dbName).open();
      expect(raw.backendDB().version).toBe(COLLECTION_IDB_VERSION);
      raw.close();
    });
  }
});

describe('an older database is left to Dexie', () => {
  it('defers a v3 database (below the current version) to Dexie, which upgrades it', async () => {
    const slug = freshSlug('v3');
    const name = `flashcards-db-${slug}`;
    const v3 = new Dexie(name);
    v3.version(3).stores({
      events: 'id, [device+seq], hlc, type, card_id, local_seq',
      cards_cache: 'id, deck_id, due',
      meta: 'key',
      media: 'hash',
      snapshots: 'key',
      kv: 'key',
      backups: 'backup_id, created_at',
      backup_blobs: 'id',
    });
    const hlc = createHlcState('dev-a', 1);
    await v3.table('meta').put({ key: 'device', value: { deviceId: 'dev-a', seq: 7, hlc } });
    await v3.table('cards_cache').put({ id: 'c1', deck_id: 'd1', due: 1 });
    v3.close();

    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    let answered = false;
    const meta = lazy.getDeviceMeta().then((m) => {
      answered = true;
      return m;
    });
    // The reader declined: the read waits for Dexie.
    await new Promise((r) => setTimeout(r, 20));
    expect(answered).toBe(false);
    held.release();
    expect((await meta)?.seq).toBe(7);
    lazy.close();

    const raw = await new Dexie(name).open();
    expect(raw.verno).toBe(4);
    expect(await raw.table('cards_cache').count()).toBe(0);
    raw.close();
  });

  it('defers a database missing a store the reads use', async () => {
    const slug = freshSlug('odd');
    const name = `flashcards-db-${slug}`;
    // Right version number, wrong shape: never read by the boot reader.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(name, COLLECTION_IDB_VERSION);
      req.onupgradeneeded = () => req.result.createObjectStore('kv', { keyPath: 'key' });
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error ?? new Error('open failed'));
    });
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    let answered = false;
    void lazy.getLocalSnapshot().then(
      () => (answered = true),
      () => (answered = true),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(answered).toBe(false);
    held.release();
    lazy.close();
  });
});

describe('connections and ordering', () => {
  it('closes the reader’s connection on a version change from elsewhere, then leaves reads to Dexie', async () => {
    const slug = freshSlug('vchange');
    await seedCollection(slug);
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    expect((await lazy.getDeviceMeta())?.seq).toBe(2);

    // Another connection upgrading is not blocked by the reader's open connection.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(lazy.dbName, COLLECTION_IDB_VERSION + 10);
      req.onblocked = () => reject(new Error('blocked by the boot reader'));
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error ?? new Error('open failed'));
    });

    let answered = false;
    void lazy.getSyncConfig().then(
      () => (answered = true),
      () => (answered = true),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(answered).toBe(false);
    held.release();
    lazy.close();
  });

  it('reads after a write come from Dexie, so they see it', async () => {
    const slug = freshSlug('ryw');
    await seedCollection(slug);
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    const hlc = createHlcState('dev-a', 5);
    const write = lazy.setDeviceMeta({ deviceId: 'dev-a', seq: 9, hlc });
    const read = lazy.getDeviceMeta();
    held.release();
    await write;
    expect((await read)?.seq).toBe(9);
    lazy.close();
  });

  it('keeps issue order: a write issued after a read the reader has not opened for waits for it', async () => {
    const slug = freshSlug('order');
    await seedCollection(slug);
    // The reader's open stalls (databases() held back) while Dexie loads at once.
    let releaseOpen: () => void = () => undefined;
    const opening = new Promise<void>((r) => {
      releaseOpen = r;
    });
    const idb = withoutDatabases(indexedDB);
    (idb as { databases?: () => Promise<IDBDatabaseInfo[]> }).databases = async () => {
      await opening;
      return indexedDB.databases();
    };
    const lazy = new LazyWebStorage(slug, { idb });
    const hlc = createHlcState('dev-a', 5);

    const before = lazy.getDeviceMeta();
    let written = false;
    const write = lazy.setDeviceMeta({ deviceId: 'dev-a', seq: 9, hlc }).then(() => {
      written = true;
    });
    const after = lazy.getDeviceMeta();
    await new Promise((r) => setTimeout(r, 50));
    // Dexie is up by now, but the write waits for the read issued before it.
    expect(written).toBe(false);

    releaseOpen();
    expect((await before)?.seq).toBe(2);
    await write;
    expect((await after)?.seq).toBe(9);
    lazy.close();
  });

  it('closes for good: a Dexie that loads after close is closed too', async () => {
    const slug = freshSlug('closed');
    await seedCollection(slug);
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, { loadDexie: held.loadDexie });
    lazy.close();
    held.release();
    await expect(lazy.getDeviceMeta()).rejects.toThrow();
    await expect(lazy.setKv('k', 1)).rejects.toThrow();
  });

  it('retries a Dexie chunk that failed to load', async () => {
    const slug = freshSlug('retry');
    let attempts = 0;
    // The boot-time load fails only once the first call is waiting on it.
    let failFirst!: (err: Error) => void;
    const firstLoad = new Promise<never>((_, reject) => {
      failFirst = reject;
    });
    const lazy = new LazyWebStorage(slug, {
      loadDexie: async () => {
        attempts++;
        if (attempts === 1) return firstLoad;
        return import('../src/storage/dexie-storage.ts');
      },
    });
    const first = lazy.setKv('k', 'v');
    // Let the call reach the shared load before it fails.
    await new Promise((r) => setTimeout(r, 0));
    expect(attempts).toBe(1);
    failFirst(new Error('chunk failed'));
    // A call that shares the failed load fails with it; the next one loads again.
    await expect(first).rejects.toThrow('chunk failed');
    await lazy.setKv('k', 'v');
    expect(await lazy.getKv('k')).toBe('v');
    expect(attempts).toBe(2);
    lazy.close();
  });
});

/** Calls `count` whenever `db` is closed. */
function onClose(db: IDBDatabase, count: () => void): void {
  const close = db.close.bind(db);
  db.close = () => {
    count();
    close();
  };
}

/**
 * `indexedDB` whose `open` answers only once `release` is called (never, unless it is), and whose
 * `databases()` never answers. Counts the opens and the closes of the connections it handed out;
 * `succeeded` settles once a released open has answered.
 */
function stalledOpen() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let answered: () => void = () => undefined;
  const succeeded = new Promise<void>((r) => {
    answered = r;
  });
  let opens = 0;
  let closes = 0;
  const countClose = () => {
    closes++;
  };
  const idb = {
    databases: () => new Promise<IDBDatabaseInfo[]>(() => undefined),
    open: (name: string) => {
      opens++;
      const fake = {} as { -readonly [K in keyof IDBOpenDBRequest]?: IDBOpenDBRequest[K] };
      void gate.then(() => {
        const real = indexedDB.open(name);
        const forward = (type: 'onsuccess' | 'onerror' | 'onupgradeneeded') => (e: Event) => {
          if (type === 'onsuccess') {
            onClose(real.result, countClose);
          }
          Object.assign(fake, { result: real.result, transaction: real.transaction });
          (fake[type] as ((e: Event) => void) | null | undefined)?.(e);
          if (type !== 'onupgradeneeded') answered();
        };
        real.onsuccess = forward('onsuccess');
        real.onerror = forward('onerror');
        real.onupgradeneeded = forward('onupgradeneeded');
      });
      return fake as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
  return {
    idb,
    release: () => release(),
    succeeded,
    get opens() {
      return opens;
    },
    get closes() {
      return closes;
    },
  };
}

/** `deleteDatabase` of the collection, reporting whether an open connection blocked it. */
function deleteBlocked(slug: string): Promise<boolean> {
  let blocked = false;
  return new Promise<boolean>((resolve, reject) => {
    const del = indexedDB.deleteDatabase(`flashcards-db-${slug}`);
    del.onblocked = () => {
      blocked = true;
    };
    del.onsuccess = () => resolve(blocked);
    del.onerror = () => reject(del.error ?? new Error('delete failed'));
  });
}

describe('LazyWebStorage when IndexedDB does not open', () => {
  it('a boot read gives up with a timeout error when the open never answers', async () => {
    const slug = freshSlug('stalled');
    const stalled = stalledOpen();
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, {
      idb: stalled.idb,
      loadDexie: held.loadDexie,
      openTimeoutMs: 50,
    });
    const read = lazy.getDeviceMeta();
    await expect(read).rejects.toMatchObject({ name: 'StorageOpenTimeoutError' });
    // The database list that never answered did not hold the open back.
    expect(stalled.opens).toBe(1);
    lazy.close();
  });

  it('an open that succeeds after the reader gave up is closed at once; a retry reads from Dexie', async () => {
    const slug = freshSlug('late');
    await seedCollection(slug);
    const stalled = stalledOpen();
    const held = heldDexie();
    const lazy = new LazyWebStorage(slug, {
      idb: stalled.idb,
      loadDexie: held.loadDexie,
      openTimeoutMs: 50,
    });
    await expect(lazy.getDeviceMeta()).rejects.toMatchObject({ name: STORAGE_OPEN_TIMEOUT });

    // On a loaded machine the boot deadline can fire in the same tick as the list's; the reader's
    // own deadline (20 ms) is set by then, so this wait lets it run out first.
    await new Promise((r) => setTimeout(r, 60));
    stalled.release(); // The open succeeds late, after the reader gave up.
    await stalled.succeeded;
    // Closed without `lazy.close()`: nothing is leaked, and a delete is not blocked by it.
    expect(stalled.closes).toBe(1);
    expect(await deleteBlocked(slug)).toBe(false);
    await seedCollection(slug);

    held.release();
    expect((await lazy.getDeviceMeta())?.seq).toBe(2);
    expect((await lazy.getSyncConfig())?.connectedAt).toBe(12345);
    expect(stalled.opens).toBe(1);
    expect(held.loaded).toBe(1);
    lazy.close();
  });

  it('a write does not hang when the reader’s open never settles: Dexie answers, once', async () => {
    const slug = freshSlug('hung-reader');
    await seedCollection(slug);
    const stalled = stalledOpen();
    let setKvCalls = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const lazy = new LazyWebStorage(slug, {
        idb: stalled.idb,
        loadDexie: async () => {
          const m = await import('../src/storage/dexie-storage.ts');
          class Counted extends m.DexieStorage {
            override setKv(key: string, value: unknown): Promise<void> {
              setKvCalls++;
              return super.setKv(key, value);
            }
          }
          return { DexieStorage: Counted };
        },
      });
      let readDone = false;
      let writeDone = false;
      const read = lazy.getDeviceMeta().finally(() => {
        readDone = true;
      });
      const write = lazy.setKv('k', 'v').finally(() => {
        writeDone = true;
      });
      // The database list gives up at 2 s, the reader's open 4 s later.
      await vi.advanceTimersByTimeAsync(5_900);
      expect(readDone || writeDone, 'nothing answers while the reader may still open').toBe(false);
      expect(setKvCalls).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      // The read falls back to Dexie, before the 10 s boot deadline, and the write follows it.
      expect((await read)?.seq).toBe(2);
      await write;
      expect(writeDone).toBe(true);
      expect(setKvCalls).toBe(1);
      expect(await lazy.getKv('k')).toBe('v');

      // The reader's open answers at last: it is closed, never read from.
      stalled.release();
      await stalled.succeeded;
      expect(stalled.closes).toBe(1);
      expect((await lazy.getDeviceMeta())?.seq).toBe(2);
      expect(setKvCalls).toBe(1);
      expect(stalled.opens).toBe(1);
      lazy.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

/** A collection Dexie must upgrade from v1 (no `local_seq`, no kv store), with two events. */
async function seedV1(slug: string): Promise<void> {
  const v1 = new Dexie(`flashcards-db-${slug}`);
  v1.version(1).stores({
    events: 'id, [device+seq], hlc, type, card_id',
    cards_cache: 'id, deck_id, due',
    meta: 'key',
    media: 'hash',
  });
  const row = (seq: number) => ({
    id: `e${seq}`,
    device: 'dev-a',
    seq,
    hlc: `01950000000${seq}-0000-dev-a`,
    type: 'PreferencesChanged',
    v: 1,
    payload: { preferences: {} },
  });
  await v1.table('events').bulkPut([row(1), row(2)]);
  const hlc = createHlcState('dev-a', 1);
  await v1.table('meta').put({ key: 'device', value: { deviceId: 'dev-a', seq: 2, hlc } });
  v1.close();
}

/**
 * The `indexedDB` Dexie opens with, for the collection `name`: `'slow'` runs the upgrade at once
 * but holds the open's success until `release` (an upgrade still running); `'hung'` never answers.
 */
function dexieOpenFor(name: string, mode: 'slow' | 'hung') {
  const real = indexedDB;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let upgradeStarted = 0;
  const idb = {
    open: (n: string, v?: number) => {
      if (n !== name) return v === undefined ? real.open(n) : real.open(n, v);
      const fake = {} as { -readonly [K in keyof IDBOpenDBRequest]?: IDBOpenDBRequest[K] };
      if (mode === 'hung') return fake as IDBOpenDBRequest;
      const req = v === undefined ? real.open(n) : real.open(n, v);
      for (const key of ['result', 'transaction', 'error', 'readyState'] as const) {
        Object.defineProperty(fake, key, { get: () => req[key] });
      }
      const forward =
        (type: 'onsuccess' | 'onerror' | 'onupgradeneeded' | 'onblocked', held = false) =>
        (e: Event) => {
          const fire = () => (fake[type] as ((e: Event) => void) | null | undefined)?.(e);
          if (held) void gate.then(fire);
          else fire();
        };
      req.onupgradeneeded = (e) => {
        upgradeStarted = Date.now();
        forward('onupgradeneeded')(e);
      };
      req.onsuccess = forward('onsuccess', true);
      req.onerror = forward('onerror');
      req.onblocked = forward('onblocked');
      return fake as IDBOpenDBRequest;
    },
    deleteDatabase: (n: string) => real.deleteDatabase(n),
    cmp: (a: unknown, b: unknown) => real.cmp(a, b),
    databases: () => real.databases(),
  } as IDBFactory;
  return {
    idb,
    release: () => release(),
    get upgradeStarted() {
      return upgradeStarted;
    },
  };
}

describe('LazyWebStorage while Dexie upgrades an old collection', () => {
  const realIdb = Dexie.dependencies.indexedDB;
  afterEach(() => {
    Dexie.dependencies.indexedDB = realIdb;
  });

  it('does not time out while the upgrade runs, then answers; a retry after it boots normally', async () => {
    const slug = freshSlug('upgrade');
    await seedV1(slug);
    const slow = dexieOpenFor(`flashcards-db-${slug}`, 'slow');
    Dexie.dependencies.indexedDB = slow.idb;
    // Generous: the upgrade must start inside this window even on a loaded machine under coverage.
    const openTimeoutMs = 1000;
    let upgrades = 0;
    const lazy = new LazyWebStorage(slug, { openTimeoutMs, onUpgrade: () => upgrades++ });
    let settled = false;
    const meta = lazy.getDeviceMeta().finally(() => {
      settled = true;
    });
    // The reader declines v1; Dexie upgrades it, and its open is still running past the deadline.
    const giveUpAt = Date.now() + openTimeoutMs * 2;
    while (!slow.upgradeStarted && !settled && Date.now() < giveUpAt) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(slow.upgradeStarted, 'Dexie’s upgrade never started').toBeGreaterThan(0);
    expect(settled, 'the open settled before the upgrade started').toBe(false);
    expect(upgrades, 'the upgrade callback ran').toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, openTimeoutMs * 3));
    expect(settled).toBe(false);
    slow.release();
    expect((await meta)?.seq).toBe(2);
    lazy.close();
    Dexie.dependencies.indexedDB = realIdb;

    // Try again (a reload): the upgraded database opens at once from the boot reader.
    const held = heldDexie();
    const again = new LazyWebStorage(slug, { loadDexie: held.loadDexie, openTimeoutMs });
    expect((await again.getDeviceMeta())?.seq).toBe(2);
    expect(await again.getMaxLocalSeq()).toBe(2);
    expect((await again.getAllEvents()).map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(held.loaded).toBe(0);
    again.close();
  }, 20_000);

  it('still times out when Dexie’s open of an old collection never answers (no upgrade began)', async () => {
    const slug = freshSlug('upgrade-hung');
    await seedV1(slug);
    Dexie.dependencies.indexedDB = dexieOpenFor(`flashcards-db-${slug}`, 'hung').idb;
    const lazy = new LazyWebStorage(slug, { openTimeoutMs: 50 });
    await expect(lazy.getDeviceMeta()).rejects.toMatchObject({ name: STORAGE_OPEN_TIMEOUT });
    lazy.close();
  });

  it('does not call onUpgrade for a fresh install', async () => {
    const onUpgrade = vi.fn();
    const lazy = new LazyWebStorage(freshSlug('noupgrade'), { onUpgrade });
    await lazy.setDeviceMeta({ deviceId: 'd', seq: 0, hlc: createHlcState('d', 1) });
    expect(onUpgrade).not.toHaveBeenCalled();
    lazy.close();
  });
});
