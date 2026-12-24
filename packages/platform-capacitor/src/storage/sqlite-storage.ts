import {
  localSnapshotKeyOf,
  localSnapshotKeys,
  type FlashEvent,
  type SyncCursorState,
} from '@flash/core';
import {
  LocalSnapshotUnreadableError,
  type DeviceMeta,
  type LocalSnapshotRecord,
  type BackupStore,
  type MediaBlob,
  type StoredBackupInfo,
  type Storage,
  type SyncConfig,
} from '@flash/platform';
import { base64ToBytes, bytesToBase64 } from '@flash/platform-web/base64';
import { snapshotFromJson, snapshotToJson } from './snapshot-json.ts';

/** One SQL statement and its bound parameters. */
export interface SqlStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

export interface SqliteDriver {
  execute(sql: string, params?: readonly unknown[]): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /**
   * Runs `statements` in order inside one transaction: all of them take effect, or (when one
   * fails, and the promise rejects) none of them do (D11).
   */
  executeBatch(statements: readonly SqlStatement[]): Promise<void>;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS events (
    local_seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    device TEXT NOT NULL,
    seq INTEGER NOT NULL,
    hlc TEXT NOT NULL,
    type TEXT NOT NULL,
    v INTEGER NOT NULL,
    card_id TEXT,
    payload_json TEXT NOT NULL,
    extra_fields_json TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_device_seq ON events(device, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_events_hlc ON events(hlc)`,
  `CREATE INDEX IF NOT EXISTS idx_events_card_id ON events(card_id)`,
  // Keyset pagination in `getEvents` seeks on (hlc, id).
  `CREATE INDEX IF NOT EXISTS idx_events_hlc_id ON events(hlc, id)`,
  `CREATE TABLE IF NOT EXISTS media (
    hash TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    bytes_b64 TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS backups (
    backup_id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    info_json TEXT NOT NULL,
    bytes_b64 TEXT NOT NULL
  )`,
  // Archives in chunks, so no single SQL parameter or row carries a whole (up to 100 MB) backup
  // across the native bridge. `backups.bytes_b64` stays empty for chunked rows.
  `CREATE TABLE IF NOT EXISTS backup_chunks (
    backup_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    b64 TEXT NOT NULL,
    PRIMARY KEY (backup_id, idx)
  )`,
  // Serialized local snapshots for large collections (25k+ notes) also exceed Android's bridge
  // JSON string budget as a single row, so store them in bounded text chunks too. Each write uses
  // a new `gen`; each format's `__local_snapshot_meta` kv row names its current generation.
  `CREATE TABLE IF NOT EXISTS local_snapshot_chunks (
    gen TEXT NOT NULL,
    idx INTEGER NOT NULL,
    chunk TEXT NOT NULL,
    PRIMARY KEY (gen, idx)
  )`,
  // An earlier development build's single-generation chunk table.
  `DROP TABLE IF EXISTS snapshot_chunks`,
  // The materialized card cache, written on every persist and never read (review P5): boot reads
  // the local snapshot plus newer events instead. Its rows were derived from events, so nothing
  // is lost; dropping the table drops its index too.
  `DROP TABLE IF EXISTS cards_cache`,
] as const;

interface SnapshotMeta {
  gen: string;
  chunks: number;
  localSeq: number;
  savedAt: number;
}

const KNOWN_ENVELOPE_KEYS = new Set(['id', 'device', 'seq', 'hlc', 'type', 'v', 'payload']);
const META_KV_KEY = '__device_meta';
const SYNC_CURSOR_KV_KEY = 'sync_cursor';
const SYNC_CONFIG_KV_KEY = 'sync_config';
const SNAPSHOT_KV_KEY = '__local_snapshot';
const SNAPSHOT_META_KV_KEY = '__local_snapshot_meta';

/** The kv row naming a snapshot key's current chunk generation; `latest` keeps the row it had. */
function snapshotMetaKey(key: string): string {
  return key === 'latest' ? SNAPSHOT_META_KV_KEY : `${SNAPSHOT_META_KV_KEY}:${key}`;
}

function isSnapshotMeta(meta: unknown): meta is SnapshotMeta {
  if (typeof meta !== 'object' || meta === null) return false;
  const m = meta as Partial<SnapshotMeta>;
  return typeof m.gen === 'string' && Number.isInteger(m.chunks) && (m.chunks ?? 0) > 0;
}
const SNAPSHOT_CHUNK_CHARS = 512 * 1024;
/** Bounded parallel chunk reads so JS decoding overlaps native bridge latency without exceeding Android's bridge budget. */
const SNAPSHOT_READ_CONCURRENCY = 4;
/** SQLite `PRAGMA user_version` for `SCHEMA_STATEMENTS`; returning launches skip all 14 DDL statements. */
const SCHEMA_VERSION = 1;
const EVENT_QUERY_PAGE = 500;
/**
 * Bounds for one `executeBatch` call. On Capacitor a batch is one bridge call, so it stays well
 * under Android's bridge string budget (see the snapshot chunks); a study batch is one call.
 */
const TXN_MAX_STATEMENTS = 500;
const TXN_MAX_CHARS = 1024 * 1024;

function extractCardId(event: FlashEvent): string | null {
  if (
    event.payload &&
    typeof event.payload === 'object' &&
    'card_id' in event.payload &&
    typeof (event.payload as { card_id?: unknown }).card_id === 'string'
  ) {
    return (event.payload as { card_id: string }).card_id;
  }
  return null;
}

function extractExtraFields(event: FlashEvent): Record<string, unknown> | null {
  let extras: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(event as unknown as Record<string, unknown>)) {
    if (!KNOWN_ENVELOPE_KEYS.has(k)) {
      if (!extras) extras = {};
      extras[k] = v;
    }
  }
  return extras;
}

export interface StoredEventDbRow {
  local_seq: number;
  id: string;
  device: string;
  seq: number;
  hlc: string;
  type: string;
  v: number;
  card_id: string | null;
  payload_json: string;
  extra_fields_json: string | null;
}

function rowToEvent(row: StoredEventDbRow): FlashEvent {
  const base: Record<string, unknown> = {
    ...(row.extra_fields_json
      ? (JSON.parse(row.extra_fields_json) as Record<string, unknown>)
      : {}),
    id: row.id,
    device: row.device,
    seq: row.seq,
    hlc: row.hlc,
    type: row.type,
    v: row.v,
    payload: JSON.parse(row.payload_json) as unknown,
  };
  return base as unknown as FlashEvent;
}

function eventInsert(ev: FlashEvent): SqlStatement {
  const extras = extractExtraFields(ev);
  return {
    sql: `INSERT OR IGNORE INTO events (id, device, seq, hlc, type, v, card_id, payload_json, extra_fields_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      ev.id,
      ev.device,
      ev.seq,
      ev.hlc,
      ev.type,
      ev.v,
      extractCardId(ev),
      JSON.stringify(ev.payload ?? null),
      extras ? JSON.stringify(extras) : null,
    ],
  };
}

function kvUpsert(key: string, value: unknown): SqlStatement {
  return {
    sql: `INSERT OR REPLACE INTO kv (key, value_json) VALUES (?, ?)`,
    params: [key, JSON.stringify(value)],
  };
}

function statementChars(statement: SqlStatement): number {
  let n = statement.sql.length;
  for (const p of statement.params) n += typeof p === 'string' ? p.length : 8;
  return n;
}

/** Splits `statements`, in order, into transactions within the `TXN_MAX_*` bounds. */
function toTransactions(statements: readonly SqlStatement[]): SqlStatement[][] {
  const out: SqlStatement[][] = [];
  let current: SqlStatement[] = [];
  let chars = 0;
  for (const statement of statements) {
    const size = statementChars(statement);
    if (
      current.length > 0 &&
      (current.length >= TXN_MAX_STATEMENTS || chars + size > TXN_MAX_CHARS)
    ) {
      out.push(current);
      current = [];
      chars = 0;
    }
    current.push(statement);
    chars += size;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** Raw archive bytes per `backup_chunks` row (base64 makes each row about 1.4 MB). */
const BACKUP_CHUNK_BYTES = 1024 * 1024;

/** Media hashes the kept backups list (`StoredBackupInfo.media_hashes`), from their JSON rows. */
function mediaKeptByBackups(infoJson: readonly string[]): Set<string> {
  const keep = new Set<string>();
  for (const raw of infoJson) {
    try {
      const info = JSON.parse(raw) as { media_hashes?: unknown };
      if (!Array.isArray(info.media_hashes)) continue;
      for (const h of info.media_hashes) if (typeof h === 'string') keep.add(h.toLowerCase());
    } catch {
      // A damaged row keeps nothing.
    }
  }
  return keep;
}

/**
 * Native SQLite `Storage` adapter for Capacitor Android & iOS shells (§11, §14, §15 Phase 8).
 */
export class CapacitorSqliteStorage implements Storage {
  private readonly driver: SqliteDriver;
  private initializedPromise: Promise<void> | null = null;
  /** Tail of the queued snapshot writes; it never rejects. */
  private snapshotWrites: Promise<void> = Promise.resolve();

  /**
   * `driver` is required (N9): a build that forgot to wire the native SQLite driver used to fall
   * back to an in-memory emulator and lose every review on restart, without an error.
   */
  constructor(driver: SqliteDriver) {
    if (!driver) {
      throw new Error('CapacitorSqliteStorage needs a SQLite driver; none was passed.');
    }
    this.driver = driver;
  }

  private async ensureReady(): Promise<void> {
    if (!this.initializedPromise) {
      this.initializedPromise = (async () => {
        const versionRows = await this.driver
          .query<{ user_version?: number }>('PRAGMA user_version')
          .catch(() => []);
        if (versionRows[0]?.user_version === SCHEMA_VERSION) return;
        await this.driver.executeBatch(SCHEMA_STATEMENTS.map((sql) => ({ sql, params: [] })));
        await this.driver.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`).catch(() => undefined);
      })();
    }
    await this.initializedPromise;
  }

  async appendEvents(events: readonly FlashEvent[]): Promise<void> {
    await this.writeEvents(events, []);
  }

  /**
   * Stores `events` and the device meta that counts them in one transaction (D11), so a session
   * killed in between can't leave the meta behind and hand out those seq numbers again.
   */
  async appendEventsWithMeta(events: readonly FlashEvent[], meta: DeviceMeta): Promise<void> {
    await this.writeEvents(events, [kvUpsert(META_KV_KEY, meta)]);
  }

  /**
   * One transaction per `TXN_MAX_*` slice, with `tail` in the last one. A batch too big for one
   * transaction (an import) that fails part way keeps its earlier slices without the meta; boot
   * then moves the seq past those events (`getDeviceEventsAfterSeq` in apps/web/src/main.tsx).
   */
  private async writeEvents(
    events: readonly FlashEvent[],
    tail: readonly SqlStatement[],
  ): Promise<void> {
    if (events.length === 0 && tail.length === 0) return;
    await this.ensureReady();
    for (const txn of toTransactions([...events.map(eventInsert), ...tail])) {
      // In order, so each slice's local_seq values follow the previous slice's.
      await this.driver.executeBatch(txn); // NOSONAR
    }
  }

  async getAllEvents(): Promise<FlashEvent[]> {
    await this.ensureReady();
    const out: FlashEvent[] = [];
    // Keyset pages on (hlc, id): each page starts from an index seek, not an OFFSET scan. The
    // first page's empty `afterHlc` and `afterId` take every row (ids are never empty).
    let afterHlc = '';
    let afterId = '';
    for (;;) {
      const rows = await this.driver.query<StoredEventDbRow>(
        `SELECT * FROM events WHERE hlc >= ? AND (hlc > ? OR id > ?) ORDER BY hlc ASC, id ASC LIMIT ?`,
        [afterHlc, afterHlc, afterId, EVENT_QUERY_PAGE],
      );
      for (const row of rows) out.push(rowToEvent(row));
      const last = rows.at(-1);
      if (!last || rows.length < EVENT_QUERY_PAGE) break;
      afterHlc = last.hlc;
      afterId = last.id;
    }
    return out;
  }

  async getDeviceEventsAfterSeq(deviceId: string, afterSeq: number): Promise<FlashEvent[]> {
    await this.ensureReady();
    const rows = await this.driver.query<StoredEventDbRow>(
      `SELECT * FROM events WHERE device = ? AND seq > ? ORDER BY seq ASC`,
      [deviceId, afterSeq],
    );
    return rows.map(rowToEvent);
  }

  async getEventsAfterLocalSeq(
    afterLocalSeq: number,
  ): Promise<{ events: FlashEvent[]; maxLocalSeq: number }> {
    await this.ensureReady();
    const events: FlashEvent[] = [];
    let maxLocalSeq = afterLocalSeq;
    for (;;) {
      const rows = await this.driver.query<StoredEventDbRow>(
        `SELECT * FROM events WHERE local_seq > ? ORDER BY local_seq ASC LIMIT ?`,
        [maxLocalSeq, EVENT_QUERY_PAGE],
      );
      for (const row of rows) {
        events.push(rowToEvent(row));
        if (row.local_seq > maxLocalSeq) maxLocalSeq = row.local_seq;
      }
      if (rows.length < EVENT_QUERY_PAGE) break;
    }
    return { events, maxLocalSeq };
  }

  async getMaxLocalSeq(): Promise<number> {
    await this.ensureReady();
    const rows = await this.driver.query<{ max_seq: number }>(
      `SELECT COALESCE(MAX(local_seq), 0) AS max_seq FROM events`,
    );
    return rows[0]?.max_seq ?? 0;
  }

  async getDeviceMeta(): Promise<DeviceMeta | undefined> {
    return this.getKv<DeviceMeta>(META_KV_KEY);
  }

  async setDeviceMeta(meta: DeviceMeta): Promise<void> {
    await this.setKv(META_KV_KEY, meta);
  }

  /**
   * Stores `move.meta`'s new device ID in place of `oldDeviceId` (W04), all in one transaction:
   * the old ID's events are written again under the new ID (same seq, HLC and payload, new event
   * IDs), beside the originals. `kv` rows land with them. SQLite makes the copies, so the log never
   * crosses the bridge.
   */
  async replaceDeviceId(
    oldDeviceId: string,
    move: {
      meta: DeviceMeta;
      cursor?: SyncCursorState;
      kv?: Readonly<Record<string, unknown>>;
    },
  ): Promise<void> {
    await this.ensureReady();
    const copyEvents = {
      sql: `INSERT INTO events (id, device, seq, hlc, type, v, card_id, payload_json, extra_fields_json)
         SELECT lower(hex(randomblob(16))), ?, seq, hlc, type, v, card_id, payload_json, extra_fields_json
         FROM events WHERE device = ? ORDER BY seq ASC`,
      params: [move.meta.deviceId, oldDeviceId],
    };
    await this.driver.executeBatch([
      // Not with nothing to copy: the batch call of the SQLite plugin is made for inserts that add
      // a row, and no device has tested one that adds none.
      ...(move.meta.seq > 0 ? [copyEvents] : []),
      kvUpsert(META_KV_KEY, move.meta),
      ...(move.cursor ? [kvUpsert(SYNC_CURSOR_KV_KEY, move.cursor)] : []),
      ...Object.entries(move.kv ?? {}).map(([key, value]) => kvUpsert(key, value)),
    ]);
  }

  async getSyncCursor(): Promise<SyncCursorState | undefined> {
    return this.getKv<SyncCursorState>(SYNC_CURSOR_KV_KEY);
  }

  async setSyncCursor(cursor: SyncCursorState): Promise<void> {
    await this.setKv(SYNC_CURSOR_KV_KEY, cursor);
  }

  async getSyncConfig(): Promise<SyncConfig | undefined> {
    return this.getKv<SyncConfig>(SYNC_CONFIG_KV_KEY);
  }

  async setSyncConfig(config: SyncConfig): Promise<void> {
    await this.setKv(SYNC_CONFIG_KV_KEY, config);
  }

  private readSnapshotChunk(gen: string, idx: number): Promise<{ chunk: string }[]> {
    return this.driver.query<{ chunk: string }>(
      `SELECT chunk FROM local_snapshot_chunks WHERE gen = ? AND idx = ?`,
      [gen, idx],
    );
  }

  /**
   * The first readable snapshot under `localSnapshotKeys()`, newest format first, never a newer
   * format's. One that is there but can't be read whole is passed over for an older format's, marked
   * `newerUnreadable` (boot replays the log over it, once it has checked the two hold all that
   * was synced); when none can be read, this rejects with the first
   * `LocalSnapshotUnreadableError`, not `undefined`: boot then checks the event log before it
   * trusts it (CS-02), and the next save replaces it.
   */
  async getLocalSnapshot(): Promise<LocalSnapshotRecord | undefined> {
    await this.snapshotWrites;
    let unreadable: LocalSnapshotUnreadableError | undefined;
    for (const key of localSnapshotKeys()) {
      const meta = await this.getKv<SnapshotMeta>(snapshotMetaKey(key)); // NOSONAR
      if (!isSnapshotMeta(meta)) continue;
      try {
        const record = await this.readChunkedSnapshot(meta); // NOSONAR (S9382): newest first
        return unreadable ? { ...record, newerUnreadable: true } : record;
      } catch (err) {
        if (!(err instanceof LocalSnapshotUnreadableError)) throw err;
        unreadable ??= err;
      }
    }
    let legacy: LocalSnapshotRecord | undefined;
    try {
      legacy = await this.getKv<LocalSnapshotRecord>(SNAPSHOT_KV_KEY);
    } catch (err) {
      // A legacy single-row snapshot can be too big to read back across the bridge (the reason
      // for chunking).
      throw (
        unreadable ??
        new LocalSnapshotUnreadableError(`The saved snapshot could not be read: ${String(err)}`)
      );
    }
    if (!unreadable) return legacy;
    if (legacy === undefined) throw unreadable;
    return { ...legacy, newerUnreadable: true };
  }

  private async readChunkedSnapshot(meta: SnapshotMeta): Promise<LocalSnapshotRecord> {
    const parts = new Array<string>(meta.chunks);
    // Pipeline up to SNAPSHOT_READ_CONCURRENCY chunk queries at a time: each response still
    // carries a single <= 512 KB chunk, while hiding JS<->native bridge round-trip latency.
    for (let base = 0; base < meta.chunks; base += SNAPSHOT_READ_CONCURRENCY) {
      const end = Math.min(meta.chunks, base + SNAPSHOT_READ_CONCURRENCY);
      const batch: Promise<void>[] = [];
      for (let idx = base; idx < end; idx++) {
        batch.push(
          this.readSnapshotChunk(meta.gen, idx).then((rows) => {
            const part = rows[0]?.chunk;
            if (part === undefined) {
              throw new LocalSnapshotUnreadableError(
                `Part ${idx + 1} of ${meta.chunks} of the saved snapshot is missing.`,
              );
            }
            parts[idx] = part;
          }),
        );
      }
      await Promise.all(batch); // NOSONAR (S9382): bounded concurrency keeps bridge payloads <= 512 KB
    }
    let snapshot: LocalSnapshotRecord['snapshot'];
    try {
      snapshot = snapshotFromJson(parts.join(''));
    } catch (err) {
      throw new LocalSnapshotUnreadableError(
        `The saved snapshot could not be read: ${String(err)}`,
      );
    }
    return { snapshot, localSeq: meta.localSeq, savedAt: meta.savedAt };
  }

  /**
   * Writes the chunks under a new generation and switches the meta row to it last, so a failed
   * or interrupted write leaves the previous snapshot whole. Writes run one at a time.
   */
  async setLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
    const run = this.snapshotWrites.then(() => this.writeLocalSnapshot(record));
    this.snapshotWrites = run.catch(() => undefined);
    return run;
  }

  private async writeLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
    await this.ensureReady();
    const metaKey = snapshotMetaKey(localSnapshotKeyOf(record.snapshot));
    const previous = await this.getKv<SnapshotMeta>(metaKey).catch(() => undefined);
    const raw = snapshotToJson(record.snapshot);
    const gen = globalThis.crypto.randomUUID();
    let chunks = 0;
    try {
      let start = 0;
      do {
        let end = Math.min(raw.length, start + SNAPSHOT_CHUNK_CHARS);
        // Never split a surrogate pair (a code point above U+FFFF starting at the last unit): a lone
        // half does not survive the UTF-8 conversion on the way into SQLite.
        if (end < raw.length && (raw.codePointAt(end - 1) ?? 0) > 0xffff) end--;
        await this.driver.execute(
          `INSERT INTO local_snapshot_chunks (gen, idx, chunk) VALUES (?, ?, ?)`,
          [gen, chunks, raw.slice(start, end)],
        );
        chunks++;
        start = end;
      } while (start < raw.length);
    } catch (err) {
      await this.driver
        .execute(`DELETE FROM local_snapshot_chunks WHERE gen = ?`, [gen])
        .catch(() => undefined);
      throw err;
    }
    const meta: SnapshotMeta = {
      gen,
      chunks,
      localSeq: record.localSeq,
      savedAt: record.savedAt,
    };
    await this.setKv(metaKey, meta);
    // Only this key's own earlier generation goes, and chunks no meta row names (a write cut off
    // before its meta row): another format's snapshot stays whole, so a build rolled back to it, or
    // forward again, still finds its own (`localSnapshotKeys`).
    if (isSnapshotMeta(previous) && previous.gen !== gen) {
      await this.driver.execute(`DELETE FROM local_snapshot_chunks WHERE gen = ?`, [previous.gen]);
    }
    await this.deleteOrphanSnapshotChunks();
    // The single-row snapshot from before chunks is an older `latest`: only a new one replaces it.
    if (metaKey === SNAPSHOT_META_KV_KEY) await this.deleteKv(SNAPSHOT_KV_KEY);
  }

  /** Deletes the chunks of generations that no format's meta row names. */
  private async deleteOrphanSnapshotChunks(): Promise<void> {
    const prefix = `${SNAPSHOT_META_KV_KEY}:`;
    const metaRows = await this.driver.query<{ value_json: string }>(
      `SELECT value_json FROM kv WHERE key = ? OR substr(key, 1, ?) = ?`,
      [SNAPSHOT_META_KV_KEY, prefix.length, prefix],
    );
    const named = new Set<string>();
    for (const row of metaRows) {
      try {
        const meta = JSON.parse(row.value_json) as unknown;
        if (isSnapshotMeta(meta)) named.add(meta.gen);
      } catch {
        // A meta row that isn't JSON names no generation.
      }
    }
    const gens = await this.driver.query<{ gen: string }>(
      `SELECT DISTINCT gen FROM local_snapshot_chunks`,
    );
    for (const { gen } of gens) {
      if (named.has(gen)) continue;
      await this.driver.execute(`DELETE FROM local_snapshot_chunks WHERE gen = ?`, [gen]); // NOSONAR
    }
  }

  async getKv<T = unknown>(key: string): Promise<T | undefined> {
    await this.ensureReady();
    const rows = await this.driver.query<{ value_json: string }>(
      `SELECT value_json FROM kv WHERE key = ?`,
      [key],
    );
    const raw = rows[0]?.value_json;
    return raw !== undefined ? (JSON.parse(raw) as T) : undefined;
  }

  async setKv(key: string, value: unknown): Promise<void> {
    await this.ensureReady();
    const { sql, params } = kvUpsert(key, value);
    await this.driver.execute(sql, params);
  }

  async deleteKv(key: string): Promise<void> {
    await this.ensureReady();
    await this.driver.execute(`DELETE FROM kv WHERE key = ?`, [key]);
  }

  async putMedia(media: MediaBlob): Promise<void> {
    await this.ensureReady();
    await this.driver.execute(
      `INSERT OR REPLACE INTO media (hash, mime, bytes_b64) VALUES (?, ?, ?)`,
      [media.hash.toLowerCase(), media.mime, bytesToBase64(media.bytes)],
    );
  }

  async getMedia(hash: string): Promise<MediaBlob | undefined> {
    await this.ensureReady();
    const rows = await this.driver.query<{ hash: string; mime: string; bytes_b64: string }>(
      `SELECT hash, mime, bytes_b64 FROM media WHERE hash = ?`,
      [hash.toLowerCase()],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      hash: row.hash,
      mime: row.mime,
      bytes: base64ToBytes(row.bytes_b64),
    };
  }

  async listMediaHashes(): Promise<string[]> {
    await this.ensureReady();
    const rows = await this.driver.query<{ hash: string }>(`SELECT hash FROM media`);
    return rows.map((r) => r.hash);
  }

  async deleteMedia(hash: string): Promise<void> {
    await this.ensureReady();
    await this.driver.execute(`DELETE FROM media WHERE hash = ?`, [hash.toLowerCase()]);
  }

  /** Rolling backups in the `backups` table (manifest JSON beside the archive). */
  private orphanSweep: Promise<void> | null = null;

  async openBackupStore(): Promise<BackupStore> {
    await this.ensureReady();
    const driver = this.driver;
    // Chunks a failed or interrupted write left behind (no `backups` row): once per launch.
    this.orphanSweep ??= driver
      .execute(`DELETE FROM backup_chunks WHERE backup_id NOT IN (SELECT backup_id FROM backups)`)
      .catch(() => undefined);
    await this.orphanSweep;
    return {
      // The row is written last, so a backup is listed only once all its chunks are in. A failed
      // write (a full disk) removes what it wrote; an interrupted one is swept at the next launch.
      list: async () => {
        const rows = await driver.query<{ info_json: string }>(
          `SELECT info_json FROM backups ORDER BY created_at DESC`,
        );
        return rows.map((r) => JSON.parse(r.info_json) as StoredBackupInfo);
      },
      put: async (info, bytes) => {
        const id = info.backup_id;
        try {
          await driver.execute(`DELETE FROM backups WHERE backup_id = ?`, [id]);
          await driver.execute(`DELETE FROM backup_chunks WHERE backup_id = ?`, [id]);
          for (let idx = 0; idx * BACKUP_CHUNK_BYTES < bytes.byteLength; idx++) {
            const chunk = bytes.subarray(idx * BACKUP_CHUNK_BYTES, (idx + 1) * BACKUP_CHUNK_BYTES);
            await driver.execute(
              `INSERT INTO backup_chunks (backup_id, idx, b64) VALUES (?, ?, ?)`,
              [id, idx, bytesToBase64(chunk)],
            );
          }
          await driver.execute(
            `INSERT OR REPLACE INTO backups (backup_id, created_at, info_json, bytes_b64) VALUES (?, ?, ?, ?)`,
            [id, info.created_at, JSON.stringify(info), ''],
          );
        } catch (err) {
          await driver
            .execute(`DELETE FROM backup_chunks WHERE backup_id = ?`, [id])
            .catch(() => undefined);
          throw err;
        }
      },
      getBytes: async (backupId) => {
        const rows = await driver.query<{ bytes_b64: string }>(
          `SELECT bytes_b64 FROM backups WHERE backup_id = ?`,
          [backupId],
        );
        const row = rows[0];
        if (!row) return undefined;
        if (row.bytes_b64) return base64ToBytes(row.bytes_b64);
        const parts: Uint8Array[] = [];
        for (let idx = 0; ; idx++) {
          const chunk = await driver.query<{ b64: string }>(
            `SELECT b64 FROM backup_chunks WHERE backup_id = ? AND idx = ?`,
            [backupId, idx],
          );
          if (!chunk[0]) break;
          parts.push(base64ToBytes(chunk[0].b64));
        }
        const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
        let offset = 0;
        for (const part of parts) {
          out.set(part, offset);
          offset += part.byteLength;
        }
        return out;
      },
      delete: async (backupId) => {
        await driver.execute(`DELETE FROM backup_chunks WHERE backup_id = ?`, [backupId]);
        await driver.execute(`DELETE FROM backups WHERE backup_id = ?`, [backupId]);
      },
    };
  }

  async requestPersistence(): Promise<boolean> {
    // Native SQLite on-device storage is inherently persistent (exempt from browser eviction).
    return true;
  }

  /**
   * Rebuilds the database file (`VACUUM`), so free pages keep nothing an older build deleted
   * before `secure_delete` was on (e.g. tokens moved to the Keychain / Keystore). Slow on a large
   * collection: run it once, not on every launch.
   */
  async scrubFreePages(): Promise<void> {
    await this.ensureReady();
    await this.driver.execute('VACUUM');
  }

  /** Clears the collection. Backups stay, and so does the media a kept backup lists. */
  async clearAll(): Promise<void> {
    await this.ensureReady();
    // A snapshot write still queued would otherwise land after the clear.
    await this.snapshotWrites;
    await this.driver.execute(`DELETE FROM events`);
    const backupRows = await this.driver.query<{ info_json: string }>(
      `SELECT info_json FROM backups`,
    );
    const keep = mediaKeptByBackups(backupRows.map((r) => r.info_json));
    if (keep.size === 0) {
      await this.driver.execute(`DELETE FROM media`);
    } else {
      const rows = await this.driver.query<{ hash: string }>(`SELECT hash FROM media`);
      for (const { hash } of rows) {
        if (!keep.has(hash.toLowerCase())) {
          await this.driver.execute(`DELETE FROM media WHERE hash = ?`, [hash]);
        }
      }
    }
    await this.driver.execute(`DELETE FROM local_snapshot_chunks`);
    await this.driver.execute(`DELETE FROM kv`);
  }
}
