import type { FlashEvent } from '@flash/core';

/**
 * The stored shapes and keys of the collection database, shared by `DexieStorage` (which owns the
 * schema, versions and every write) and the boot reader (`boot-reader.ts`, reads only). Kept free of
 * Dexie, so the boot reader stays in the initial chunk without it.
 */

export interface StoredEventRow {
  id: string;
  device: string;
  seq: number;
  hlc: string;
  type: string;
  v: number;
  card_id?: string;
  local_seq?: number;
  payload: unknown;
  /** Any extra unknown top-level envelope fields preserved verbatim for forward compatibility (§4.2). */
  extra_fields?: Record<string, unknown>;
}

/**
 * The IndexedDB version of `FlashcardsDexieDb`'s schema: Dexie stores version n as n * 10. The boot
 * reader reads only a database at exactly this version and leaves any other to Dexie. A test keeps
 * the two in step: raise it with every new `this.version(n)` in `dexie-storage.ts`.
 */
export const COLLECTION_IDB_VERSION = 40;

export const LOCAL_SEQ_COUNTER_KEY = '__local_seq_counter';
export const SYNC_CURSOR_KEY = 'sync_cursor';
export const SYNC_CONFIG_KEY = 'sync_config';
export const LATEST_SNAPSHOT_KEY = 'latest';
export const DEVICE_META_KEY = 'device';

/** The IndexedDB database of a `?device=<slug>` session, or the real one. */
export function collectionDbName(deviceSlug?: string): string {
  return deviceSlug ? `flashcards-db-${deviceSlug}` : 'flashcards-db';
}

export function rowToFlashEvent(r: StoredEventRow): FlashEvent {
  const base: Record<string, unknown> = {
    ...(r.extra_fields ?? {}),
    id: r.id,
    device: r.device,
    seq: r.seq,
    hlc: r.hlc,
    type: r.type,
    v: r.v,
    payload: r.payload,
  };
  return base as unknown as FlashEvent;
}
