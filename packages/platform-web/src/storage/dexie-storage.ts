import {
  createHlcState,
  localSnapshotKeyOf,
  localSnapshotKeys,
  uuidv7,
  type FlashEvent,
  type SyncCursorState,
} from '@flash/core';
import type {
  DeviceMeta,
  LocalSnapshotRecord,
  BackupStore,
  MediaBlob,
  Storage,
  SyncConfig,
} from '@flash/platform';
import Dexie, { type Table } from 'dexie';
import {
  collectionDbName,
  DEVICE_META_KEY,
  LOCAL_SEQ_COUNTER_KEY,
  rowToFlashEvent,
  SYNC_CONFIG_KEY,
  SYNC_CURSOR_KEY,
  type StoredEventRow,
} from './rows.ts';

interface StoredMetaRow {
  key: string;
  value: DeviceMeta;
}

interface StoredMediaRow {
  hash: string;
  mime: string;
  bytes: Uint8Array;
}

interface StoredSnapshotRow {
  key: string;
  value: LocalSnapshotRecord;
}

interface StoredKvRow {
  key: string;
  value: unknown;
}

const KNOWN_ENVELOPE_KEYS = new Set(['id', 'device', 'seq', 'hlc', 'type', 'v', 'payload']);

export class FlashcardsDexieDb extends Dexie {
  events!: Table<StoredEventRow, string>;
  /**
   * The materialized card cache: written on every persist until v4 and never read (review P5).
   * v4 empties it; the store stays declared because a stale PWA tab still on an older build opens
   * this database at v4 (Dexie retries on a VersionError) and still writes to it.
   */
  cards_cache!: Table<unknown, string>;
  meta!: Table<StoredMetaRow, string>;
  media!: Table<StoredMediaRow, string>;
  snapshots!: Table<StoredSnapshotRow, string>;
  kv!: Table<StoredKvRow, string>;

  /** `onUpgrade` is called as Dexie starts upgrading an existing database to this schema. */
  constructor(dbName: string, onUpgrade?: () => void) {
    super(dbName);
    this.version(1).stores({
      events: 'id, [device+seq], hlc, type, card_id',
      cards_cache: 'id, deck_id, due',
      meta: 'key',
      media: 'hash',
    });
    this.version(2)
      .stores({
        events: 'id, [device+seq], hlc, type, card_id, local_seq',
        cards_cache: 'id, deck_id, due',
        meta: 'key',
        media: 'hash',
        snapshots: 'key',
        kv: 'key',
      })
      .upgrade(async (tx) => {
        onUpgrade?.();
        const eventsTable = tx.table<StoredEventRow, string>('events');
        const kvTable = tx.table<StoredKvRow, string>('kv');
        const all = await eventsTable.orderBy('hlc').toArray();
        let counter = 0;
        const updated: StoredEventRow[] = [];
        for (const row of all) {
          if (typeof row.local_seq === 'number' && row.local_seq > counter) {
            counter = row.local_seq;
          }
        }
        for (const row of all) {
          if (typeof row.local_seq !== 'number') {
            counter += 1;
            updated.push({ ...row, local_seq: counter });
          }
        }
        if (updated.length > 0) {
          await eventsTable.bulkPut(updated);
        }
        await kvTable.put({ key: LOCAL_SEQ_COUNTER_KEY, value: counter });
      });
    // Rolling backups (lazy: ./dexie-backup-store.ts).
    this.version(3).stores({ backups: 'backup_id, created_at', backup_blobs: 'id' });
    // P5: boot reads the local snapshot plus newer events, so the card cache goes unread. Its rows
    // were derived from events; clearing them loses nothing. Every upgrade of an existing database
    // runs this step or v2's, so `onUpgrade` hears of each.
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        onUpgrade?.();
        await tx.table('cards_cache').clear();
      });
  }
}

function extractCardId(event: FlashEvent): string | undefined {
  if (
    event.payload &&
    typeof event.payload === 'object' &&
    'card_id' in event.payload &&
    typeof (event.payload as { card_id?: unknown }).card_id === 'string'
  ) {
    return (event.payload as { card_id: string }).card_id;
  }
  return undefined;
}

function extractExtraFields(event: FlashEvent): Record<string, unknown> | undefined {
  let extras: Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(event as unknown as Record<string, unknown>)) {
    if (!KNOWN_ENVELOPE_KEYS.has(k)) {
      if (!extras) extras = {};
      extras[k] = v;
    }
  }
  return extras;
}

export class DexieStorage implements Storage {
  private readonly db: FlashcardsDexieDb;
  readonly dbName: string;

  /** `onUpgrade`: see `FlashcardsDexieDb`. */
  constructor(deviceSlug?: string, onUpgrade?: () => void) {
    this.dbName = collectionDbName(deviceSlug);
    this.db = new FlashcardsDexieDb(this.dbName, onUpgrade);
  }

  async appendEvents(events: readonly FlashEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.db.transaction('rw', this.db.events, this.db.kv, () => this.insertEvents(events));
  }

  /** Events and the device meta that counts them in one IndexedDB transaction (D11). */
  async appendEventsWithMeta(events: readonly FlashEvent[], meta: DeviceMeta): Promise<void> {
    await this.db.transaction('rw', this.db.events, this.db.kv, this.db.meta, async () => {
      await this.insertEvents(events);
      await this.db.meta.put({ key: DEVICE_META_KEY, value: meta });
    });
  }

  /** Inserts the events not stored yet. Runs inside a transaction over `events` and `kv`. */
  private async insertEvents(events: readonly FlashEvent[]): Promise<void> {
    // Deduplicate within the incoming batch first
    const unique: FlashEvent[] = [];
    const seen = new Set<string>();
    for (const ev of events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      unique.push(ev);
    }
    if (unique.length === 0) return;

    const [existing, counterRow] = await Promise.all([
      this.db.events.bulkGet(unique.map((ev) => ev.id)),
      this.db.kv.get(LOCAL_SEQ_COUNTER_KEY),
    ]);
    const toInsert: FlashEvent[] = [];
    for (let i = 0; i < unique.length; i++) {
      const ev = unique[i];
      if (ev && existing[i] === undefined) {
        toInsert.push(ev);
      }
    }
    if (toInsert.length === 0) return;

    let counter = typeof counterRow?.value === 'number' ? counterRow.value : 0;
    if (counter === 0) {
      const lastByLocalSeq = await this.db.events.orderBy('local_seq').last();
      if (typeof lastByLocalSeq?.local_seq === 'number') {
        counter = lastByLocalSeq.local_seq;
      }
    }

    const rows: StoredEventRow[] = toInsert.map((ev) => {
      counter += 1;
      const cardId = extractCardId(ev);
      const extras = extractExtraFields(ev);
      return {
        id: ev.id,
        device: ev.device,
        seq: ev.seq,
        hlc: ev.hlc,
        type: ev.type,
        v: ev.v,
        payload: ev.payload,
        local_seq: counter,
        ...(cardId !== undefined ? { card_id: cardId } : {}),
        ...(extras !== undefined ? { extra_fields: extras } : {}),
      };
    });

    await Promise.all([
      this.db.events.bulkPut(rows),
      this.db.kv.put({ key: LOCAL_SEQ_COUNTER_KEY, value: counter }),
    ]);
  }

  async getAllEvents(): Promise<FlashEvent[]> {
    const rows = await this.db.events.orderBy('hlc').toArray();
    return rows.map(rowToFlashEvent);
  }

  async getDeviceEventsAfterSeq(deviceId: string, afterSeq: number): Promise<FlashEvent[]> {
    const rows = await this.db.events
      .where('[device+seq]')
      .between([deviceId, afterSeq], [deviceId, Number.MAX_SAFE_INTEGER], false, true)
      .toArray();
    rows.sort((a, b) => a.seq - b.seq);
    return rows.map(rowToFlashEvent);
  }

  async getEventsAfterLocalSeq(
    afterLocalSeq: number,
  ): Promise<{ events: FlashEvent[]; maxLocalSeq: number }> {
    const rows = await this.db.events.where('local_seq').above(afterLocalSeq).sortBy('local_seq');
    let maxLocalSeq = afterLocalSeq;
    for (const r of rows) {
      if (typeof r.local_seq === 'number' && r.local_seq > maxLocalSeq) {
        maxLocalSeq = r.local_seq;
      }
    }
    return {
      events: rows.map(rowToFlashEvent),
      maxLocalSeq,
    };
  }

  async getMaxLocalSeq(): Promise<number> {
    const counterRow = await this.db.kv.get(LOCAL_SEQ_COUNTER_KEY);
    if (typeof counterRow?.value === 'number') {
      return counterRow.value;
    }
    const last = await this.db.events.orderBy('local_seq').last();
    return typeof last?.local_seq === 'number' ? last.local_seq : 0;
  }

  async getDeviceMeta(): Promise<DeviceMeta | undefined> {
    const row = await this.db.meta.get(DEVICE_META_KEY);
    return row?.value;
  }

  async setDeviceMeta(meta: DeviceMeta): Promise<void> {
    await this.db.meta.put({ key: DEVICE_META_KEY, value: meta });
  }

  async ensureDeviceMeta(defaultDeviceId?: string): Promise<DeviceMeta> {
    const existing = await this.getDeviceMeta();
    if (existing) return existing;
    const deviceId = defaultDeviceId ?? `web-${uuidv7().slice(0, 12)}`;
    const meta: DeviceMeta = {
      deviceId,
      seq: 0,
      hlc: createHlcState(deviceId, 0),
    };
    await this.setDeviceMeta(meta);
    return meta;
  }

  async getSyncCursor(): Promise<SyncCursorState | undefined> {
    return this.getKv<SyncCursorState>(SYNC_CURSOR_KEY);
  }

  async setSyncCursor(cursor: SyncCursorState): Promise<void> {
    await this.setKv(SYNC_CURSOR_KEY, cursor);
  }

  async getSyncConfig(): Promise<SyncConfig | undefined> {
    return this.getKv<SyncConfig>(SYNC_CONFIG_KEY);
  }

  async setSyncConfig(config: SyncConfig): Promise<void> {
    await this.setKv(SYNC_CONFIG_KEY, config);
  }

  /** The first of `localSnapshotKeys()` with a row: this build's format, then older ones. */
  async getLocalSnapshot(): Promise<LocalSnapshotRecord | undefined> {
    for (const key of localSnapshotKeys()) {
      const row = await this.db.snapshots.get(key); // NOSONAR
      if (row) return row.value;
    }
    return undefined;
  }

  async setLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
    await this.db.snapshots.put({ key: localSnapshotKeyOf(record.snapshot), value: record });
  }

  async getKv<T = unknown>(key: string): Promise<T | undefined> {
    const row = await this.db.kv.get(key);
    return row?.value as T | undefined;
  }

  async setKv(key: string, value: unknown): Promise<void> {
    await this.db.kv.put({ key, value });
  }

  async deleteKv(key: string): Promise<void> {
    await this.db.kv.delete(key);
  }

  async putMedia(media: MediaBlob): Promise<void> {
    await this.db.media.put({
      hash: media.hash,
      mime: media.mime,
      bytes: media.bytes,
    });
  }

  async getMedia(hash: string): Promise<MediaBlob | undefined> {
    const row = await this.db.media.get(hash);
    if (!row) return undefined;
    return { hash: row.hash, mime: row.mime, bytes: row.bytes };
  }

  async listMediaHashes(): Promise<string[]> {
    return this.db.media.toCollection().primaryKeys();
  }

  async deleteMedia(hash: string): Promise<void> {
    await this.db.media.delete(hash);
  }

  openBackupStore(): Promise<BackupStore> {
    return import('./dexie-backup-store.ts').then((m) => m.createDexieBackupStore(this.db));
  }

  async requestPersistence(): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        return await navigator.storage.persist();
      }
    } catch {
      // Ignore storage persistence rejections in restricted contexts
    }
    return false;
  }

  /** Clears the collection. Backups stay, and so does the media a kept backup lists. */
  async clearAll(): Promise<void> {
    const backups = this.db.table<{ media_hashes?: unknown }, string>('backups');
    await this.db.transaction(
      'rw',
      [
        this.db.events,
        this.db.cards_cache,
        this.db.meta,
        this.db.media,
        this.db.snapshots,
        this.db.kv,
        backups,
      ],
      async () => {
        const keep = new Set<string>();
        for (const info of await backups.toArray()) {
          if (!Array.isArray(info.media_hashes)) continue;
          for (const h of info.media_hashes) if (typeof h === 'string') keep.add(h.toLowerCase());
        }
        await this.db.events.clear();
        await this.db.cards_cache.clear();
        await this.db.meta.clear();
        if (keep.size === 0) await this.db.media.clear();
        else await this.db.media.filter((m) => !keep.has(m.hash.toLowerCase())).delete();
        await this.db.snapshots.clear();
        await this.db.kv.clear();
      },
    );
  }

  close(): void {
    this.db.close();
  }
}
