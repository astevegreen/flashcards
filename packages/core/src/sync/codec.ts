import { Gunzip, gzipSync } from 'fflate';
import type { FlashEvent } from '../events/types.ts';
import { encodeUtf8 } from '../ids.ts';
import { decodeUtf8 } from '../utf8-decode.ts';
import {
  APP_SYNC_VERSION,
  SYNC_FORMAT_VERSION,
  SYNC_V1_PREFIX,
  type DeviceHead,
  type SegmentRange,
  type SyncManifest,
  type SyncSnapshot,
} from './types.ts';

export const SYNC_CODEC_LIMITS = {
  maxCompressedBytes: 10 * 1024 * 1024, // 10 MiB
  maxUncompressedBytes: 25 * 1024 * 1024, // 25 MiB
} as const;

/**
 * Caps for `snapshots/<id>-<seq>.json.gz`. The compressed cap is the codec's, so transport read
 * caps are unchanged; the decompressed cap is higher because a collection's state is mostly
 * repetitive JSON (a 20k-card collection measured 69.7 MiB raw, 5.07 MiB gzipped). It still bounds
 * a gzip bomb. Builds before this read snapshots only up to 25 MiB raw: they skip a bigger one
 * and replay segments, as they did when no snapshot was written.
 */
export const SYNC_SNAPSHOT_LIMITS = {
  maxCompressedBytes: SYNC_CODEC_LIMITS.maxCompressedBytes,
  maxUncompressedBytes: 128 * 1024 * 1024, // 128 MiB
} as const;

export const SYNC_MEDIA_LIMITS = {
  maxMediaBlobBytes: 10 * 1024 * 1024, // 10 MiB
} as const;

export const SAFE_SYNC_MEDIA_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'mp3',
  'ogg',
  'wav',
  'm4a',
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/**
 * Returns the canonical §4.2 media sync object path: `media/<sha256[0..2]>/<sha256>.<ext>`.
 * Validates hash & extension against path traversal and unsafe extensions (§13).
 */
export function mediaObjectPath(hash: string, ext: string): string {
  const normHash = hash.trim().toLowerCase();
  const normExt = ext.trim().toLowerCase().replace(/^\./, '');
  if (!SHA256_HEX_RE.test(normHash)) {
    throw new SyncCodecError(`Invalid SHA-256 media hash: "${hash}"`);
  }
  if (!SAFE_SYNC_MEDIA_EXTENSIONS.has(normExt)) {
    throw new SyncCodecError(`Unsupported media file extension: "${ext}"`);
  }
  return `media/${normHash.slice(0, 2)}/${normHash}.${normExt}`;
}

export class SyncCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncCodecError';
  }
}

const DEVICE_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;

export function sanitizeDeviceId(deviceId: string): string {
  if (
    !deviceId ||
    deviceId === '.' ||
    deviceId === '..' ||
    deviceId.includes('/') ||
    deviceId.includes('\\') ||
    deviceId.includes('\0') ||
    !DEVICE_ID_REGEX.test(deviceId)
  ) {
    throw new SyncCodecError(`Invalid device ID for sync path: "${deviceId}"`);
  }
  return deviceId;
}

export function manifestPath(): string {
  return `${SYNC_V1_PREFIX}/manifest.json`;
}

export function devicesPrefix(): string {
  return `${SYNC_V1_PREFIX}/devices/`;
}

export function deviceHeadPath(deviceId: string): string {
  const safeId = sanitizeDeviceId(deviceId);
  return `${SYNC_V1_PREFIX}/devices/${safeId}/head.json`;
}

export function deviceSegmentPath(deviceId: string, segmentNumber: number): string {
  const safeId = sanitizeDeviceId(deviceId);
  if (!Number.isInteger(segmentNumber) || segmentNumber < 1) {
    throw new SyncCodecError(`Invalid segment number: ${segmentNumber}`);
  }
  const padded = String(segmentNumber).padStart(6, '0');
  return `${SYNC_V1_PREFIX}/devices/${safeId}/seg-${padded}.jsonl.gz`;
}

export function snapshotsPrefix(): string {
  return `${SYNC_V1_PREFIX}/snapshots/`;
}

export function snapshotPath(deviceId: string, seq: number): string {
  const safeId = sanitizeDeviceId(deviceId);
  if (!Number.isInteger(seq) || seq < 0) {
    throw new SyncCodecError(`Invalid snapshot sequence number: ${seq}`);
  }
  return `${SYNC_V1_PREFIX}/snapshots/${safeId}-${seq}.json.gz`;
}

export function parseDeviceHeadPath(path: string): string | null {
  const prefix = devicesPrefix();
  const suffix = '/head.json';
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null;
  const rawId = path.slice(prefix.length, path.length - suffix.length);
  if (
    !rawId ||
    rawId.includes('/') ||
    !DEVICE_ID_REGEX.test(rawId) ||
    rawId === '.' ||
    rawId === '..'
  ) {
    return null;
  }
  return rawId;
}

export function parseSnapshotPath(path: string): { deviceId: string; seq: number } | null {
  const prefix = snapshotsPrefix();
  const suffix = '.json.gz';
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null;
  const stem = path.slice(prefix.length, path.length - suffix.length);
  if (stem.includes('/')) return null;
  const lastDash = stem.lastIndexOf('-');
  if (lastDash <= 0) return null;
  const deviceId = stem.slice(0, lastDash);
  const seqStr = stem.slice(lastDash + 1);
  if (
    !/^\d+$/.test(seqStr) ||
    !DEVICE_ID_REGEX.test(deviceId) ||
    deviceId === '.' ||
    deviceId === '..'
  ) {
    return null;
  }
  const seq = Number.parseInt(seqStr, 10);
  if (!Number.isSafeInteger(seq)) return null;
  return { deviceId, seq };
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1 && chunks[0]) return chunks[0];
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Input is fed to fflate in slices this size, so the uncompressed cap trips early (§13). */
const GUNZIP_SLICE_BYTES = 4096;

/**
 * The one capped gunzip both decoders share: the whole-buffer {@link safeGunzip} and the streamed
 * {@link safeGunzipStream} push the same bytes through it, so they return the same output and
 * refuse the same files. Only the error text for an over-cap compressed size differs, since a
 * stream doesn't know its total.
 */
class CappedGunzip {
  private readonly chunks: Uint8Array[] = [];
  private totalUncompressed = 0;
  private streamError: SyncCodecError | null = null;
  private readonly gunzip: Gunzip;
  private readonly maxUncompressed: number;

  constructor(maxUncompressed: number) {
    this.maxUncompressed = maxUncompressed;
    this.gunzip = new Gunzip((chunk) => {
      if (this.streamError) return;
      if (chunk.byteLength > 0) {
        this.totalUncompressed += chunk.byteLength;
        if (this.totalUncompressed > this.maxUncompressed) {
          this.streamError = new SyncCodecError(
            `Decompressed sync payload exceeds limit (${this.maxUncompressed} bytes).`,
          );
          return;
        }
        this.chunks.push(chunk);
      }
    });
  }

  /** Pushes `input` in slices; `final` marks the last bytes of the payload. */
  push(input: Uint8Array, final: boolean): void {
    try {
      for (let offset = 0; offset < input.byteLength; offset += GUNZIP_SLICE_BYTES) {
        const end = Math.min(offset + GUNZIP_SLICE_BYTES, input.byteLength);
        this.gunzip.push(input.subarray(offset, end), final && end >= input.byteLength);
        if (this.streamError) throw this.streamError;
      }
    } catch (err) {
      if (this.streamError) throw this.streamError;
      if (err instanceof SyncCodecError) throw err;
      throw new SyncCodecError(
        `Failed to decompress gzip sync payload: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  result(): Uint8Array {
    return concatChunks(this.chunks, this.totalUncompressed);
  }
}

function gunzipCaps(limits?: Partial<typeof SYNC_CODEC_LIMITS>): {
  maxCompressed: number;
  maxUncompressed: number;
} {
  return {
    maxCompressed: limits?.maxCompressedBytes ?? SYNC_CODEC_LIMITS.maxCompressedBytes,
    maxUncompressed: limits?.maxUncompressedBytes ?? SYNC_CODEC_LIMITS.maxUncompressedBytes,
  };
}

/**
 * Streaming gzip decompression with strict compressed & uncompressed byte caps (§13)
 * so gzip bombs abort immediately before exhausting memory.
 */
export function safeGunzip(
  compressed: Uint8Array,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
): Uint8Array {
  const { maxCompressed, maxUncompressed } = gunzipCaps(limits);

  if (compressed.byteLength === 0) {
    throw new SyncCodecError('Empty gzip payload.');
  }
  if (compressed.byteLength > maxCompressed) {
    throw new SyncCodecError(
      `Compressed sync payload exceeds limit (${compressed.byteLength} > ${maxCompressed} bytes).`,
    );
  }

  const gunzip = new CappedGunzip(maxUncompressed);
  gunzip.push(compressed, true);
  return gunzip.result();
}

/**
 * A sync file read as a stream of byte chunks (`SyncStoreTransport.readStream`). It is an
 * `AsyncIterable` so `@flash/core` needs no DOM `ReadableStream` type; leaving the loop early
 * (a cap, a corrupt file) calls the iterator's `return()`, which cancels the download.
 */
export type SyncByteStream = AsyncIterable<Uint8Array>;

/**
 * {@link safeGunzip} over a stream: the same caps, the same output, but the compressed bytes are
 * never held whole, and a file past `maxCompressedBytes` is refused (and its stream cancelled) as
 * soon as it passes the cap instead of after it was read in full. `onCompressedBytes` gets the
 * compressed size once the stream ends.
 */
export async function safeGunzipStream(
  stream: SyncByteStream,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
  onCompressedBytes?: (bytes: number) => void,
): Promise<Uint8Array> {
  const { maxCompressed, maxUncompressed } = gunzipCaps(limits);
  const gunzip = new CappedGunzip(maxUncompressed);
  let compressedBytes = 0;
  // One chunk is held back so the last bytes are pushed with `final`, exactly as `safeGunzip`.
  let held: Uint8Array | null = null;
  for await (const chunk of stream) {
    if (chunk.byteLength === 0) continue;
    compressedBytes += chunk.byteLength;
    if (compressedBytes > maxCompressed) {
      throw new SyncCodecError(
        `Compressed sync payload exceeds limit (more than ${maxCompressed} bytes).`,
      );
    }
    if (held) gunzip.push(held, false);
    held = chunk;
  }
  if (!held) throw new SyncCodecError('Empty gzip payload.');
  gunzip.push(held, true);
  onCompressedBytes?.(compressedBytes);
  return gunzip.result();
}

const HLC_FORMAT = /^[\da-f]{12}-[\da-f]{4}-./;

/** Encodes events as gzipped JSONL preserving all properties verbatim. */
export function encodeEventsSegment(events: readonly FlashEvent[]): Uint8Array {
  const jsonl = events.map((ev) => JSON.stringify(ev)).join('\n') + (events.length > 0 ? '\n' : '');
  return gzipSync(encodeUtf8(jsonl), { level: 6 });
}

/** Decodes a gzipped JSONL segment, preserving unknown event types and extra fields verbatim. */
export function decodeEventsSegment(
  compressed: Uint8Array,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
): FlashEvent[] {
  return parseEventsSegment(safeGunzip(compressed, limits));
}

/**
 * {@link decodeEventsSegment} over a streamed read: the same events, byte for byte, and the same
 * caps, enforced while the file streams in.
 */
export async function decodeEventsSegmentStream(
  stream: SyncByteStream,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
): Promise<FlashEvent[]> {
  return parseEventsSegment(await safeGunzipStream(stream, limits));
}

function parseEventsSegment(rawBytes: Uint8Array): FlashEvent[] {
  const text = decodeUtf8(rawBytes);
  const lines = text.split(/\r?\n/);
  const events: FlashEvent[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      throw new SyncCodecError(
        `Invalid JSON on segment line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new SyncCodecError(`Invalid event object on segment line ${i + 1}.`);
    }
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj['id'] !== 'string' ||
      typeof obj['device'] !== 'string' ||
      typeof obj['seq'] !== 'number' ||
      !Number.isFinite(obj['seq']) ||
      typeof obj['hlc'] !== 'string' ||
      // The format `formatHlc` writes: an odd one would break `receiveHlc` or win every LWW.
      !HLC_FORMAT.test(obj['hlc']) ||
      typeof obj['type'] !== 'string' ||
      typeof obj['v'] !== 'number'
    ) {
      throw new SyncCodecError(`Malformed event envelope on segment line ${i + 1}.`);
    }
    // Preserve entire object verbatim including any unknown future fields
    events.push(parsed as FlashEvent);
  }

  return events;
}

export function encodeManifest(manifest: SyncManifest): Uint8Array {
  return encodeUtf8(JSON.stringify(manifest, null, 2));
}

export function decodeManifest(bytes: Uint8Array): SyncManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(bytes));
  } catch (err) {
    throw new SyncCodecError(
      `Invalid sync manifest JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncCodecError('Invalid sync manifest object.');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj['collection_id'] !== 'string' ||
    !obj['collection_id'] ||
    typeof obj['format_version'] !== 'number' ||
    typeof obj['min_app_version'] !== 'string' ||
    typeof obj['created_at'] !== 'number'
  ) {
    throw new SyncCodecError('Missing required fields in sync manifest.');
  }
  return {
    collection_id: obj['collection_id'],
    format_version: obj['format_version'],
    min_app_version: obj['min_app_version'],
    created_at: obj['created_at'],
    ...(typeof obj['updated_at'] === 'number' ? { updated_at: obj['updated_at'] } : {}),
  };
}

export function encodeDeviceHead(head: DeviceHead): Uint8Array {
  return encodeUtf8(JSON.stringify(head));
}

export function decodeDeviceHead(bytes: Uint8Array): DeviceHead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(bytes));
  } catch (err) {
    throw new SyncCodecError(
      `Invalid device head JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncCodecError('Invalid device head object.');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj['device_id'] !== 'string' ||
    typeof obj['last_segment'] !== 'number' ||
    typeof obj['last_seq'] !== 'number' ||
    typeof obj['updated_at'] !== 'number'
  ) {
    throw new SyncCodecError('Missing required fields in device head.');
  }
  let segments: SegmentRange[] | undefined;
  if (Array.isArray(obj['segments'])) {
    segments = [];
    for (const rawSeg of obj['segments']) {
      if (rawSeg && typeof rawSeg === 'object' && !Array.isArray(rawSeg)) {
        const s = rawSeg as Record<string, unknown>;
        if (
          typeof s['seg'] === 'number' &&
          typeof s['from_seq'] === 'number' &&
          typeof s['to_seq'] === 'number' &&
          typeof s['count'] === 'number'
        ) {
          segments.push({
            seg: s['seg'],
            from_seq: s['from_seq'],
            to_seq: s['to_seq'],
            count: s['count'],
          });
        }
      }
    }
  }
  return {
    device_id: obj['device_id'],
    last_segment: obj['last_segment'],
    last_seq: obj['last_seq'],
    updated_at: obj['updated_at'],
    ...(segments !== undefined ? { segments } : {}),
  };
}

export function encodeSyncSnapshot(snapshot: SyncSnapshot): Uint8Array {
  return gzipSync(encodeUtf8(JSON.stringify(snapshot)), { level: 6 });
}

/**
 * The gzipped snapshot, or `null` when it is past what {@link decodeSyncSnapshot} will read
 * (D12). Uploading it would only cost bandwidth: every device, this one included, skips it and
 * replays the segments instead.
 */
export function encodeReadableSyncSnapshot(
  snapshot: SyncSnapshot,
  limits?: Partial<typeof SYNC_SNAPSHOT_LIMITS>,
): Uint8Array | null {
  return encodeSyncSnapshotWithSize(snapshot, limits).encoded;
}

/**
 * {@link encodeReadableSyncSnapshot}, plus the size it reached: the gzipped size, or the raw size
 * when the raw JSON is already past the cap and is not gzipped at all.
 */
export function encodeSyncSnapshotWithSize(
  snapshot: SyncSnapshot,
  limits?: Partial<typeof SYNC_SNAPSHOT_LIMITS>,
): { encoded: Uint8Array | null; bytes: number } {
  const raw = encodeUtf8(JSON.stringify(snapshot));
  if (
    raw.byteLength > (limits?.maxUncompressedBytes ?? SYNC_SNAPSHOT_LIMITS.maxUncompressedBytes)
  ) {
    return { encoded: null, bytes: raw.byteLength };
  }
  const gz = gzipSync(raw, { level: 6 });
  const fits =
    gz.byteLength <= (limits?.maxCompressedBytes ?? SYNC_SNAPSHOT_LIMITS.maxCompressedBytes);
  return { encoded: fits ? gz : null, bytes: gz.byteLength };
}

/** Decodes a snapshot under {@link SYNC_SNAPSHOT_LIMITS} (or `limits`, field by field). */
export function decodeSyncSnapshot(
  compressed: Uint8Array,
  limits?: Partial<typeof SYNC_SNAPSHOT_LIMITS>,
): SyncSnapshot {
  return parseSyncSnapshot(safeGunzip(compressed, snapshotGunzipLimits(limits)));
}

/**
 * {@link decodeSyncSnapshot} over a streamed read: the same snapshot and the same caps, enforced
 * while the file streams in, so a snapshot past `maxCompressedBytes` is refused before it is read
 * in full. `onCompressedBytes` gets the gzipped size once the stream ends.
 */
export async function decodeSyncSnapshotStream(
  stream: SyncByteStream,
  limits?: Partial<typeof SYNC_SNAPSHOT_LIMITS>,
  onCompressedBytes?: (bytes: number) => void,
): Promise<SyncSnapshot> {
  return parseSyncSnapshot(
    await safeGunzipStream(stream, snapshotGunzipLimits(limits), onCompressedBytes),
  );
}

function snapshotGunzipLimits(
  limits?: Partial<typeof SYNC_SNAPSHOT_LIMITS>,
): Partial<typeof SYNC_CODEC_LIMITS> {
  return {
    maxCompressedBytes: limits?.maxCompressedBytes ?? SYNC_SNAPSHOT_LIMITS.maxCompressedBytes,
    maxUncompressedBytes: limits?.maxUncompressedBytes ?? SYNC_SNAPSHOT_LIMITS.maxUncompressedBytes,
  };
}

function parseSyncSnapshot(rawBytes: Uint8Array): SyncSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8(rawBytes));
  } catch (err) {
    throw new SyncCodecError(
      `Invalid sync snapshot JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncCodecError('Invalid sync snapshot object.');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj['format_version'] !== 'number' ||
    typeof obj['snapshot_version'] !== 'number' ||
    typeof obj['collection_id'] !== 'string' ||
    typeof obj['created_by'] !== 'string' ||
    typeof obj['created_at'] !== 'number' ||
    typeof obj['total_events'] !== 'number' ||
    !obj['watermarks'] ||
    typeof obj['watermarks'] !== 'object' ||
    !obj['state'] ||
    typeof obj['state'] !== 'object'
  ) {
    throw new SyncCodecError('Missing required fields in sync snapshot.');
  }
  return parsed as SyncSnapshot;
}

/** Pure semver comparison (major.minor.patch). Returns -1, 0, or 1. */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string): [number, number, number] => {
    const core = v.trim().replace(/^v/i, '').split('-')[0]?.split('+')[0] ?? '0.0.0';
    const parts = core.split('.');
    return [
      Number.parseInt(parts[0] ?? '0', 10) || 0,
      Number.parseInt(parts[1] ?? '0', 10) || 0,
      Number.parseInt(parts[2] ?? '0', 10) || 0,
    ];
  };
  const [aMaj, aMin, aPat] = parse(a);
  const [bMaj, bMin, bPat] = parse(b);
  if (aMaj !== bMaj) return aMaj < bMaj ? -1 : 1;
  if (aMin !== bMin) return aMin < bMin ? -1 : 1;
  if (aPat !== bPat) return aPat < bPat ? -1 : 1;
  return 0;
}

export interface ManifestCompatibilityResult {
  compatible: boolean;
  reason?: string;
}

/**
 * Forward/backward compatibility gate per blueprint §4.2.
 * Older app builds refuse to write to a newer `format_version` or `min_app_version`.
 */
export function checkManifestCompatibility(
  manifest: SyncManifest,
  maxFormatVersion: number = SYNC_FORMAT_VERSION,
  appVersion: string = APP_SYNC_VERSION,
): ManifestCompatibilityResult {
  if (manifest.format_version > maxFormatVersion) {
    return {
      compatible: false,
      reason: `Sync store format v${manifest.format_version} is newer than this app supports (v${maxFormatVersion}). Update the app to resume syncing writes.`,
    };
  }
  if (compareSemver(manifest.min_app_version, appVersion) > 0) {
    return {
      compatible: false,
      reason: `Sync store requires app version ${manifest.min_app_version} or newer (current: ${appVersion}). Update the app to resume syncing writes.`,
    };
  }
  return { compatible: true };
}
