import { COLLECTION_IDB_VERSION } from './rows.ts';

/**
 * Reads the collection database with plain IndexedDB, for the reads boot makes before first paint,
 * so Dexie (~27 KB gz) can load beside them instead of in the initial chunk (`lazy-storage.ts`).
 *
 * It never creates, upgrades or writes a database. It opens without a version: when there is no
 * database (a fresh install), the upgrade that would create one is aborted, and every read answers
 * empty. A database at any version other than the one Dexie's current schema has, or missing a
 * store or index the reads use, is left to Dexie: each read answers `undefined` ("ask Dexie"),
 * and Dexie opens and upgrades it as before. Its connection closes when another connection asks
 * for a version change, and when `close` is called (once Dexie is up).
 */

/** The answer of a read, or `undefined` when Dexie must answer it. */
export type BootRead<T> = { value: T } | undefined;

export interface BootReader {
  /** The row at `key` in `store` (`meta`, `kv` or `snapshots`). */
  get(store: string, key: string): Promise<BootRead<unknown>>;
  /**
   * The `events` rows in `index`'s order within `range` (all rows of the index without one). The
   * range is built only once the database is open, so a bad bound leaves the read to Dexie.
   */
  events(index: string, range?: () => IDBKeyRange): Promise<BootRead<unknown[]>>;
  /** The `events` row last in `index`'s order. */
  lastEvent(index: string): Promise<BootRead<unknown>>;
  /** Closes the connection for good; every later read answers `undefined`. */
  close(): void;
}

const STORES = ['events', 'meta', 'kv', 'snapshots'];
const EVENT_INDEXES = ['hlc', 'local_seq', '[device+seq]'];

/**
 * No database (fresh install): every read answers empty, from then until Dexie is up, without
 * looking again. That stays true because nothing else creates the database meanwhile: boot reads
 * only once it holds the single-writer lock (`writer-lock.ts`), so no other tab of this profile
 * writes, and this tab's own first write goes through Dexie and sends every later read there
 * (`lazy-storage.ts`). A browser without Web Locks has no such guard; there two tabs booting at once
 * could already race on a fresh install before this reader existed.
 */
const ABSENT = 'absent';
type Opened = IDBDatabase | typeof ABSENT | undefined;

/** Has the stores and indexes the reads use (a readonly transaction, no request). */
function usable(db: IDBDatabase): boolean {
  if (db.version !== COLLECTION_IDB_VERSION) return false;
  if (!STORES.every((s) => db.objectStoreNames.contains(s))) return false;
  const indexes = db.transaction('events', 'readonly').objectStore('events').indexNames;
  return EVENT_INDEXES.every((i) => indexes.contains(i));
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * Opens the database as it is: `ABSENT` when there is none, `undefined` to leave it to Dexie.
 * The database list may take `listMs` before the open goes ahead without it: some WebViews never
 * answer `databases()` (agy, #272), and the open alone tells a missing database apart too.
 *
 * The open itself may take `openMs`, then the reader gives up and leaves every read to Dexie: a
 * write waits for the boot reads issued before it (`lazy-storage.ts`), so an open that never
 * settles would hold every write too. An open that succeeds after that is closed at once, never
 * read from: by then reads go to Dexie, and one may already have seen a write.
 */
async function openExisting(
  idb: IDBFactory,
  name: string,
  listMs: number,
  openMs: number,
): Promise<Opened> {
  // Where the browser can list databases, a missing one is never opened at all.
  if (typeof idb.databases === 'function') {
    try {
      // The timer is left to run out: resolving the race late does nothing.
      const late = new Promise<undefined>((r) => setTimeout(r, listMs));
      const list = await Promise.race([idb.databases(), late]);
      if (list && !list.some((d) => d.name === name)) return ABSENT;
    } catch {
      // Fall through to the open below.
    }
  }
  return new Promise<Opened>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(name);
    } catch {
      return resolve(undefined);
    }
    let fresh = false;
    let gaveUp = false;
    const timer = setTimeout(() => {
      gaveUp = true;
      resolve(undefined);
    }, openMs);
    req.onupgradeneeded = () => {
      // Only a database that doesn't exist yet gets an upgrade from an open without a version.
      // Aborting it leaves nothing created; Dexie creates the database on the first write.
      fresh = true;
      req.transaction?.abort();
    };
    req.onerror = (e) => {
      e.preventDefault();
      clearTimeout(timer);
      resolve(fresh ? ABSENT : undefined);
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      if (gaveUp) {
        db.close();
        return;
      }
      let ok: boolean;
      try {
        ok = usable(db);
      } catch {
        ok = false;
      }
      if (!ok) {
        db.close();
        return resolve(undefined);
      }
      resolve(db);
    };
  });
}

/**
 * The reader opens the database at most once: a read issued while the open is pending waits for
 * that same open, and one issued after the open gave up (`openMs`) goes to Dexie. The connection
 * is closed by `close` or a version change.
 */
export function createBootReader(
  idb: IDBFactory | undefined,
  name: string,
  listMs: number,
  openMs: number,
): BootReader {
  let closed = false;
  let opening: Promise<Opened> | undefined;
  const open = (): Promise<Opened> => {
    opening ??= (idb ? openExisting(idb, name, listMs, openMs) : Promise.resolve(undefined)).then(
      (db) => {
        if (db && db !== ABSENT) {
          // Another tab or Dexie upgrading: step aside at once, and leave every later read to Dexie.
          db.onversionchange = () => {
            closed = true;
            db.close();
          };
          if (closed) db.close();
        }
        return db;
      },
    );
    return opening;
  };

  /** Runs `read` on the `events` or another store, or answers `empty` when there's no database. */
  async function run<T>(
    store: string,
    empty: T,
    read: (s: IDBObjectStore) => Promise<T>,
  ): Promise<BootRead<T>> {
    if (closed) return undefined;
    const db = await open();
    if (db === undefined || closed) return undefined;
    if (db === ABSENT) return { value: empty };
    try {
      return { value: await read(db.transaction(store, 'readonly').objectStore(store)) };
    } catch {
      // Closed under it, or any other failure: Dexie answers instead.
      return undefined;
    }
  }

  return {
    get: (store, key) =>
      run<unknown>(store, undefined, (s) => request(s.get(key) as IDBRequest<unknown>)),
    events: (index, range) =>
      run<unknown[]>('events', [], (s) => request(s.index(index).getAll(range ? range() : null))),
    lastEvent: (index) =>
      run<unknown>('events', undefined, async (s) => {
        const cursor = await request(s.index(index).openCursor(null, 'prev'));
        return cursor?.value as unknown;
      }),
    close: () => {
      closed = true;
      void opening?.then((db) => {
        if (db && db !== ABSENT) db.close();
      });
    },
  };
}
