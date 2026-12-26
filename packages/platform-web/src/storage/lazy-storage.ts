import { localSnapshotKeys, type FlashEvent, type SyncCursorState } from '@flash/core';
import type {
  BackupStore,
  DeviceMeta,
  LocalSnapshotRecord,
  MediaBlob,
  Storage,
  SyncConfig,
} from '@flash/platform';
import { loadOnceUntilFailure } from '../load-once.ts';
import { createBootReader, type BootRead, type BootReader } from './boot-reader.ts';
import type { DexieStorage } from './dexie-storage.ts';
import {
  collectionDbName,
  DEVICE_META_KEY,
  LOCAL_SEQ_COUNTER_KEY,
  rowToFlashEvent,
  SYNC_CONFIG_KEY,
  SYNC_CURSOR_KEY,
  type StoredEventRow,
} from './rows.ts';

/**
 * The web `Storage`: `DexieStorage`, loaded lazily (§8), with boot's reads served by the plain
 * IndexedDB boot reader (`boot-reader.ts`) until Dexie is up.
 *
 * The Dexie chunk starts loading when this is constructed (at boot). Every write, and every read
 * once a write has been asked for or once Dexie is up, goes through Dexie, which still owns the
 * schema, its versions and upgrades. Before that, the reads boot makes before first paint go to
 * the boot reader; one it can't answer (no usable database, an old version) falls back to Dexie.
 * The single-writer lock (`writer-lock.ts`) is taken before boot reads, so no other tab writes
 * meanwhile.
 *
 * Calls keep their issue order, as with Dexie alone: a read sees every write asked for before it
 * and none asked for after it. The boot reader takes its snapshot only once its connection is
 * open, so a write waits until every boot-reader read issued before it has answered (from the
 * reader, or from Dexie when the reader declines); every call issued after a write queues behind
 * it. Boot awaits its reads before it writes, so in practice nothing waits.
 *
 * All logic sits in module functions over `state`: `blockWrites` (`writer-handoff.ts`) replaces
 * every non-read method of this object, so a helper method here would block the reads too.
 */
interface LazyState {
  load: () => Promise<DexieStorage>;
  /** Set once Dexie is up; from then on it answers every call. */
  ready: DexieStorage | undefined;
  reader: BootReader;
  /** A write was asked for: later reads must see it, so they go to Dexie. */
  wrote: boolean;
  closed: boolean;
  /** Boot-reader reads not answered yet (a write issued now waits for them). */
  pending: Set<Promise<unknown>>;
  /** Settles once every call that must come before the next Dexie call has gone to Dexie. */
  order: Promise<unknown>;
  /** A boot read has settled, so IndexedDB answers: no read times out from then on. */
  opened: boolean;
  /** Dexie began upgrading the database's schema: no boot read times out from then on. */
  upgrading: boolean;
  openTimeoutMs: number;
}

/**
 * How long a boot read waits for IndexedDB to answer at all. A healthy open takes milliseconds,
 * well under a second on a slow phone, and a 20k-card collection's boot reads about 2 s at 4x CPU
 * throttle (`docs/perf-boot-50k.md`); some WebViews never settle the open, and then the learner
 * would wait on the splash for good. 10 s is far past a real open and short of the splash's 15 s
 * reload line.
 */
export const BOOT_OPEN_TIMEOUT_MS = 10_000;

/**
 * The `name` of the error a boot read rejects with when IndexedDB did not answer in time: boot
 * shows its retry screen for it (`apps/web/src/main.tsx`, `index.html`). A plain `Error`, not a
 * class, to keep the initial chunk small (§8).
 */
export const STORAGE_OPEN_TIMEOUT = 'StorageOpenTimeoutError';

/**
 * `read`, or a `STORAGE_OPEN_TIMEOUT` error when no boot read has settled `openTimeoutMs` after it
 * was issued. The read itself goes on: a retry waits on the same opens (the reader and Dexie each
 * open once, and the reader gives up on its own before this deadline, leaving the read to Dexie),
 * and a read that answers late marks the database open for every read after it. The
 * timer is left to run out: once a read has settled it does nothing.
 *
 * Nor does it while Dexie upgrades the schema: an old, big collection can take longer than the
 * deadline to upgrade, and the retry screen's reload would abort the upgrade, which then starts
 * over on the next boot. An open that hangs before any upgrade starts still times out.
 */
function withOpenDeadline<T>(state: LazyState, read: Promise<T>): Promise<T> {
  if (state.opened) return read;
  const settled = () => {
    state.opened = true;
  };
  read.then(settled, settled);
  return new Promise<T>((resolve, reject) => {
    read.then(resolve, reject);
    setTimeout(() => {
      if (!state.opened && !state.upgrading)
        reject(Object.assign(new Error(), { name: STORAGE_OPEN_TIMEOUT }));
    }, state.openTimeoutMs);
  });
}

/** Dexie, for a call issued now: after the writes issued earlier (and, for a write, the reads). */
function dexie(state: LazyState, write: boolean): Promise<DexieStorage> {
  if (write) {
    state.wrote = true;
    state.order = Promise.allSettled([state.order, ...state.pending]);
  }
  return state.order.then(() => state.load());
}

/** Answers from the boot reader while it may, else from Dexie. */
function bootRead<R, T>(
  state: LazyState,
  viaReader: (r: BootReader) => Promise<BootRead<R>>,
  answer: (raw: R) => T,
  viaDexie: (d: DexieStorage) => Promise<T>,
): Promise<T> {
  if (state.ready || state.wrote || state.closed) {
    return withOpenDeadline(state, dexie(state, false).then(viaDexie));
  }
  const read = (async () => {
    const got = await viaReader(state.reader);
    if (got) return answer(got.value);
    // Straight to Dexie, not behind `order`: a write issued since waits for this read.
    return viaDexie(await state.load());
  })();
  state.pending.add(read);
  const done = () => state.pending.delete(read);
  read.then(done, done);
  return withOpenDeadline(state, read);
}

/** What the Dexie chunk must provide. */
interface DexieModule {
  DexieStorage: new (deviceSlug?: string, onUpgrade?: () => void) => DexieStorage;
}

export interface LazyWebStorageOptions {
  /** The IndexedDB the boot reader opens (default `globalThis.indexedDB`). */
  idb?: IDBFactory;
  /** Loads the Dexie chunk (tests hold it back to exercise the boot reader). */
  loadDexie?: () => Promise<DexieModule>;
  /** `BOOT_OPEN_TIMEOUT_MS` unless set (tests shorten it). */
  openTimeoutMs?: number;
  /** Called once Dexie starts upgrading an existing collection's schema. */
  onUpgrade?: () => void;
}

/** The state, with the Dexie chunk already loading (beside boot's reads). */
function startState(
  deviceSlug: string | undefined,
  reader: BootReader,
  loadDexie: () => Promise<DexieModule>,
  openTimeoutMs: number,
  onUpgrade?: () => void,
): LazyState {
  const state: LazyState = {
    load: () => Promise.reject(new Error('unreachable')),
    ready: undefined,
    reader,
    wrote: false,
    closed: false,
    pending: new Set(),
    order: Promise.resolve(),
    opened: false,
    upgrading: false,
    openTimeoutMs,
  };
  state.load = loadOnceUntilFailure(() =>
    loadDexie().then((m) => {
      const storage = new m.DexieStorage(deviceSlug, () => {
        state.upgrading = true;
        onUpgrade?.();
      });
      if (state.closed) storage.close();
      state.ready = storage;
      state.reader.close();
      return storage;
    }),
  );
  // A failure here is reported by the call that needs Dexie, which retries the load.
  state.load().catch(() => undefined);
  return state;
}

function sortedBySeq(raw: unknown[]): FlashEvent[] {
  const rows = raw as StoredEventRow[];
  rows.sort((a, b) => a.seq - b.seq);
  return rows.map(rowToFlashEvent);
}

const valueOf = <T>(row: unknown): T | undefined => (row as { value?: T } | undefined)?.value;

export class LazyWebStorage implements Storage {
  readonly dbName: string;
  private readonly state: LazyState;

  constructor(deviceSlug?: string, options: LazyWebStorageOptions = {}) {
    this.dbName = collectionDbName(deviceSlug);
    const openMs = options.openTimeoutMs ?? BOOT_OPEN_TIMEOUT_MS;
    this.state = startState(
      deviceSlug,
      // The database list gets a fifth of the deadline and the reader's open two fifths; past
      // those the reader gives up, so Dexie still has two fifths to answer (and the writes, which
      // wait for the boot reads, are not held by a reader that never opens).
      createBootReader(
        options.idb ?? globalThis.indexedDB,
        this.dbName,
        openMs / 5,
        (openMs * 2) / 5,
      ),
      options.loadDexie ?? (() => import('./dexie-storage.ts')),
      openMs,
      options.onUpgrade,
    );
  }

  getSyncConfig(): Promise<SyncConfig | undefined> {
    return bootRead(
      this.state,
      (r) => r.get('kv', SYNC_CONFIG_KEY),
      (row) => valueOf<SyncConfig>(row),
      (d) => d.getSyncConfig(),
    );
  }

  getSyncCursor(): Promise<SyncCursorState | undefined> {
    return bootRead(
      this.state,
      (r) => r.get('kv', SYNC_CURSOR_KEY),
      (row) => valueOf<SyncCursorState>(row),
      (d) => d.getSyncCursor(),
    );
  }

  getDeviceMeta(): Promise<DeviceMeta | undefined> {
    return bootRead(
      this.state,
      (r) => r.get('meta', DEVICE_META_KEY),
      (row) => valueOf<DeviceMeta>(row),
      (d) => d.getDeviceMeta(),
    );
  }

  getLocalSnapshot(): Promise<LocalSnapshotRecord | undefined> {
    return bootRead(
      this.state,
      async (r) => {
        // The first key with a row, as `DexieStorage` reads it; stops where the reader can't answer.
        let got: BootRead<unknown> = { value: undefined };
        for (const key of localSnapshotKeys()) {
          got = await r.get('snapshots', key); // NOSONAR
          if (got === undefined || got.value !== undefined) break;
        }
        return got;
      },
      (row) => valueOf<LocalSnapshotRecord>(row),
      (d) => d.getLocalSnapshot(),
    );
  }

  getDeviceEventsAfterSeq(deviceId: string, afterSeq: number): Promise<FlashEvent[]> {
    return bootRead(
      this.state,
      (r) =>
        r.events('[device+seq]', () =>
          IDBKeyRange.bound([deviceId, afterSeq], [deviceId, Number.MAX_SAFE_INTEGER], true, false),
        ),
      sortedBySeq,
      (d) => d.getDeviceEventsAfterSeq(deviceId, afterSeq),
    );
  }

  getEventsAfterLocalSeq(
    afterLocalSeq: number,
  ): Promise<{ events: FlashEvent[]; maxLocalSeq: number }> {
    return bootRead(
      this.state,
      (r) => r.events('local_seq', () => IDBKeyRange.lowerBound(afterLocalSeq, true)),
      (raw) => {
        const rows = raw as StoredEventRow[];
        let maxLocalSeq = afterLocalSeq;
        for (const row of rows) {
          if (typeof row.local_seq === 'number' && row.local_seq > maxLocalSeq) {
            maxLocalSeq = row.local_seq;
          }
        }
        return { events: rows.map(rowToFlashEvent), maxLocalSeq };
      },
      (d) => d.getEventsAfterLocalSeq(afterLocalSeq),
    );
  }

  getAllEvents(): Promise<FlashEvent[]> {
    return bootRead(
      this.state,
      (r) => r.events('hlc'),
      (rows) => (rows as StoredEventRow[]).map(rowToFlashEvent),
      (d) => d.getAllEvents(),
    );
  }

  getMaxLocalSeq(): Promise<number> {
    // One read (counter, else the last event), so a write issued meanwhile waits for both parts.
    return bootRead(
      this.state,
      async (r): Promise<BootRead<number>> => {
        const counter = await r.get('kv', LOCAL_SEQ_COUNTER_KEY);
        if (!counter) return undefined;
        const value = valueOf<unknown>(counter.value);
        if (typeof value === 'number') return { value };
        const last = await r.lastEvent('local_seq');
        if (!last) return undefined;
        const seq = (last.value as StoredEventRow | undefined)?.local_seq;
        return { value: typeof seq === 'number' ? seq : 0 };
      },
      (seq) => seq,
      (d) => d.getMaxLocalSeq(),
    );
  }

  async getKv<T = unknown>(key: string): Promise<T | undefined> {
    return (await dexie(this.state, false)).getKv<T>(key);
  }

  async getMedia(hash: string): Promise<MediaBlob | undefined> {
    return (await dexie(this.state, false)).getMedia(hash);
  }

  async listMediaHashes(): Promise<string[]> {
    return (await dexie(this.state, false)).listMediaHashes();
  }

  async appendEvents(events: readonly FlashEvent[]): Promise<void> {
    return (await dexie(this.state, true)).appendEvents(events);
  }

  async appendEventsWithMeta(events: readonly FlashEvent[], meta: DeviceMeta): Promise<void> {
    return (await dexie(this.state, true)).appendEventsWithMeta(events, meta);
  }

  async setDeviceMeta(meta: DeviceMeta): Promise<void> {
    return (await dexie(this.state, true)).setDeviceMeta(meta);
  }

  async ensureDeviceMeta(defaultDeviceId?: string): Promise<DeviceMeta> {
    return (await dexie(this.state, true)).ensureDeviceMeta(defaultDeviceId);
  }

  async setSyncCursor(cursor: SyncCursorState): Promise<void> {
    return (await dexie(this.state, true)).setSyncCursor(cursor);
  }

  async setSyncConfig(config: SyncConfig): Promise<void> {
    return (await dexie(this.state, true)).setSyncConfig(config);
  }

  async setLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
    return (await dexie(this.state, true)).setLocalSnapshot(record);
  }

  async setKv(key: string, value: unknown): Promise<void> {
    return (await dexie(this.state, true)).setKv(key, value);
  }

  async deleteKv(key: string): Promise<void> {
    return (await dexie(this.state, true)).deleteKv(key);
  }

  async putMedia(media: MediaBlob): Promise<void> {
    return (await dexie(this.state, true)).putMedia(media);
  }

  async deleteMedia(hash: string): Promise<void> {
    return (await dexie(this.state, true)).deleteMedia(hash);
  }

  async openBackupStore(): Promise<BackupStore> {
    return (await dexie(this.state, true)).openBackupStore();
  }

  async requestPersistence(): Promise<boolean> {
    return (await dexie(this.state, false)).requestPersistence();
  }

  async clearAll(): Promise<void> {
    return (await dexie(this.state, true)).clearAll();
  }

  /** Closes both connections for good; Dexie, if it loads later, is closed as it comes up. */
  close(): void {
    this.state.closed = true;
    this.state.reader.close();
    this.state.ready?.close();
  }
}
