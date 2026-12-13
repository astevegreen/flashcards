import { Gunzip, gzipSync } from 'fflate';
import type { FlashEvent } from '../events/types.ts';
import { encodeUtf8 } from '../ids.ts';
import { SAFE_MEDIA_MIME_BY_EXT, safeMediaMimeForExt } from '../import/media-types.ts';
import { decodeUtf8 } from '../utf8-decode.ts';
import { createJsonStreamParser } from './json-stream.ts';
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
 * The most JSONL bytes (before gzip) the writer puts in one events segment that holds more than
 * one event. Well under `maxUncompressedBytes`, and a gzip is never more than a few hundred bytes
 * bigger than its input at this size, so also under `maxCompressedBytes`: every reader, old
 * builds too, can read the segment. An event bigger than this gets a segment of its own.
 */
export const SYNC_SEGMENT_TARGET_BYTES = 8 * 1024 * 1024; // 8 MiB

/**
 * One event too big for any reader to accept even alone in a segment. Segments are write-once, so
 * writing it would stop every other device's pull from this device for good; the engine pushes
 * the events before it and stops there instead, and the message says which event.
 */
export class SyncEventTooLargeError extends Error {
  readonly eventId: string;
  readonly seq: number;

  constructor(event: FlashEvent, detail: string) {
    super(
      `Sync can't upload change ${event.id} (${event.type}, #${event.seq}): it is ${detail}, ` +
        `more than other devices can read. Changes made on this device from it on stay on this ` +
        `device; other devices still sync.`,
    );
    this.name = 'SyncEventTooLargeError';
    this.eventId = event.id;
    this.seq = event.seq;
  }
}

/** The UTF-8 byte length of `s`, as `encodeUtf8` would encode it, without encoding it. */
function utf8ByteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** The bytes `ev` takes in a segment's JSONL, newline included. */
export function eventsSegmentLineBytes(ev: FlashEvent): number {
  return utf8ByteLength(JSON.stringify(ev)) + 1;
}

/**
 * Splits `events` into segment chunks, in order, of at most `maxCount` events and `maxBytes` bytes
 * of JSONL. A single event over `maxBytes` gets a chunk of its own (see
 * {@link encodeEventsSegmentChecked}). Deterministic: the same events give the same chunks.
 */
export function chunkEventsForSegments(
  events: readonly FlashEvent[],
  maxCount: number,
  maxBytes: number,
  lineBytes: (ev: FlashEvent) => number = eventsSegmentLineBytes,
): { events: FlashEvent[]; bytes: number }[] {
  const chunks: { events: FlashEvent[]; bytes: number }[] = [];
  let current: FlashEvent[] = [];
  let bytes = 0;
  for (const ev of events) {
    const size = lineBytes(ev);
    if (current.length > 0 && (current.length >= maxCount || bytes + size > maxBytes)) {
      chunks.push({ events: current, bytes });
      current = [];
      bytes = 0;
    }
    current.push(ev);
    bytes += size;
  }
  if (current.length > 0) chunks.push({ events: current, bytes });
  return chunks;
}

/**
 * {@link encodeEventsSegment}, refusing a segment no reader would accept (over
 * `SYNC_CODEC_LIMITS`, raw or gzipped) with a {@link SyncEventTooLargeError}. Only a chunk of one
 * oversized event can fail: {@link chunkEventsForSegments} keeps the others under the target.
 */
export function encodeEventsSegmentChecked(chunk: {
  events: readonly FlashEvent[];
  bytes: number;
}): Uint8Array {
  const first = chunk.events[0];
  const limits = SYNC_CODEC_LIMITS;
  if (first && chunk.bytes > limits.maxUncompressedBytes) {
    throw new SyncEventTooLargeError(first, `${chunk.bytes} bytes of JSON`);
  }
  const encoded = encodeEventsSegment(chunk.events);
  if (first && encoded.byteLength > limits.maxCompressedBytes) {
    throw new SyncEventTooLargeError(first, `${encoded.byteLength} bytes once compressed`);
  }
  return encoded;
}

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

/** The media extensions sync carries: the importers' accepted set, so the two can't drift. */
export const SAFE_SYNC_MEDIA_EXTENSIONS: ReadonlySet<string> = new Set(
  SAFE_MEDIA_MIME_BY_EXT.keys(),
);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function normalizeMediaExt(ext: string): string {
  return ext.trim().toLowerCase().replace(/^\./, '');
}

/**
 * Returns the canonical §4.2 media sync object path: `media/<sha256[0..2]>/<sha256>.<ext>`.
 * Validates hash & extension against path traversal and unsafe extensions (§13).
 */
export function mediaObjectPath(hash: string, ext: string): string {
  const normHash = hash.trim().toLowerCase();
  const normExt = normalizeMediaExt(ext);
  if (!SHA256_HEX_RE.test(normHash)) {
    throw new SyncCodecError(`Invalid SHA-256 media hash: "${hash}"`);
  }
  if (!SAFE_SYNC_MEDIA_EXTENSIONS.has(normExt)) {
    throw new SyncCodecError(`Unsupported media file extension: "${ext}"`);
  }
  return `media/${normHash.slice(0, 2)}/${normHash}.${normExt}`;
}

/**
 * The MIME type a synced media blob is stored with, from its checked extension (§13). A remote
 * entry's own `mime` is never trusted: one claiming `text/html` must not reach the Blob a card
 * renders. Throws {@link SyncCodecError} for an extension outside the accepted set.
 */
export function syncMediaMime(ext: string): string {
  const mime = safeMediaMimeForExt(normalizeMediaExt(ext));
  if (!mime) throw new SyncCodecError(`Unsupported media file extension: "${ext}"`);
  return mime;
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
 * Takes decompressed bytes as they come out of the gunzip, so a decoder can parse a file without
 * holding all of it (#159). `end` runs once the gzip has ended cleanly. Both throw
 * `SyncCodecError`.
 */
interface ByteSink<T> {
  push(chunk: Uint8Array): void;
  end(): T;
}

/** The sink that keeps every byte: {@link safeGunzip}'s output. */
function collectBytes(): ByteSink<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  return {
    push(chunk) {
      chunks.push(chunk);
      total += chunk.byteLength;
    },
    end: () => concatChunks(chunks, total),
  };
}

/**
 * The one capped gunzip every decoder shares: the whole-buffer and the streamed decoders push the
 * same bytes through it into the same sink, so they return the same output and refuse the same
 * files. Only the error text for an over-cap compressed size differs, since a stream doesn't know
 * its total.
 */
class CappedGunzip {
  private totalUncompressed = 0;
  private streamError: SyncCodecError | null = null;
  private readonly gunzip: Gunzip;
  private readonly maxUncompressed: number;

  constructor(maxUncompressed: number, sink: ByteSink<unknown>) {
    this.maxUncompressed = maxUncompressed;
    this.gunzip = new Gunzip((chunk) => {
      if (this.streamError || chunk.byteLength === 0) return;
      this.totalUncompressed += chunk.byteLength;
      if (this.totalUncompressed > this.maxUncompressed) {
        this.streamError = new SyncCodecError(
          `Decompressed sync payload exceeds limit (${this.maxUncompressed} bytes).`,
        );
        return;
      }
      try {
        sink.push(chunk);
      } catch (err) {
        this.streamError = err instanceof SyncCodecError ? err : new SyncCodecError(errorText(err));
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
      throw new SyncCodecError(`Failed to decompress gzip sync payload: ${errorText(err)}`);
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
  return gunzipInto(compressed, collectBytes(), limits);
}

/** {@link safeGunzip} into `sink`: what `sink.end()` returns once the gzip ended cleanly. */
function gunzipInto<T>(
  compressed: Uint8Array,
  sink: ByteSink<T>,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
): T {
  const { maxCompressed, maxUncompressed } = gunzipCaps(limits);

  if (compressed.byteLength === 0) {
    throw new SyncCodecError('Empty gzip payload.');
  }
  if (compressed.byteLength > maxCompressed) {
    throw new SyncCodecError(
      `Compressed sync payload exceeds limit (${compressed.byteLength} > ${maxCompressed} bytes).`,
    );
  }

  new CappedGunzip(maxUncompressed, sink).push(compressed, true);
  return sink.end();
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
  return gunzipStreamInto(stream, collectBytes(), limits, onCompressedBytes);
}

/** {@link safeGunzipStream} into `sink`, as {@link gunzipInto} is to {@link safeGunzip}. */
async function gunzipStreamInto<T>(
  stream: SyncByteStream,
  sink: ByteSink<T>,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
  onCompressedBytes?: (bytes: number) => void,
): Promise<T> {
  const { maxCompressed, maxUncompressed } = gunzipCaps(limits);
  const gunzip = new CappedGunzip(maxUncompressed, sink);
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
  return sink.end();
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
  return gunzipInto(compressed, eventsSegmentSink(), limits);
}

/**
 * {@link decodeEventsSegment} over a streamed read: the same events, byte for byte, and the same
 * caps, enforced while the file streams in.
 */
export async function decodeEventsSegmentStream(
  stream: SyncByteStream,
  limits?: Partial<typeof SYNC_CODEC_LIMITS>,
): Promise<FlashEvent[]> {
  return gunzipStreamInto(stream, eventsSegmentSink(), limits);
}

/**
 * Parses a JSONL segment a line at a time as it decompresses, so only the current line is held
 * as bytes and text. Lines split at the `\n` byte, which never occurs inside a UTF-8 sequence, so
 * each line decodes as it would within the whole file.
 */
function eventsSegmentSink(): ByteSink<FlashEvent[]> {
  const events: FlashEvent[] = [];
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  let lineNumber = 0;
  const line = (tail: Uint8Array) => {
    lineNumber += 1;
    const bytes =
      pending.length === 0
        ? tail
        : concatChunks([...pending, tail], pendingBytes + tail.byteLength);
    pending = [];
    pendingBytes = 0;
    const event = parseEventLine(decodeUtf8(bytes).trim(), lineNumber);
    if (event) events.push(event);
  };
  return {
    push(chunk) {
      let start = 0;
      for (let nl = chunk.indexOf(0x0a); nl >= 0; nl = chunk.indexOf(0x0a, start)) {
        line(chunk.subarray(start, nl));
        start = nl + 1;
      }
      if (start < chunk.byteLength) {
        pending.push(chunk.subarray(start));
        pendingBytes += chunk.byteLength - start;
      }
    },
    end() {
      line(new Uint8Array(0));
      return events;
    },
  };
}

/** The event on one trimmed segment line, or `null` for a blank one. */
function parseEventLine(line: string, lineNumber: number): FlashEvent | null {
  if (!line) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (err) {
    throw new SyncCodecError(`Invalid JSON on segment line ${lineNumber}: ${errorText(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncCodecError(`Invalid event object on segment line ${lineNumber}.`);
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
    throw new SyncCodecError(`Malformed event envelope on segment line ${lineNumber}.`);
  }
  // Preserve entire object verbatim including any unknown future fields
  return parsed as FlashEvent;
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
  const rawName =
    typeof obj['device_name'] === 'string' ? obj['device_name'].trim().slice(0, 64) : '';
  return {
    device_id: obj['device_id'],
    ...(rawName.length > 0 ? { device_name: rawName } : {}),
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
  return gunzipInto(compressed, syncSnapshotSink(), snapshotGunzipLimits(limits));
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
  return gunzipStreamInto(
    stream,
    syncSnapshotSink(),
    snapshotGunzipLimits(limits),
    onCompressedBytes,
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

/**
 * Parses a snapshot as it decompresses ({@link createJsonStreamParser}): peak memory is the parsed
 * snapshot plus one gunzip chunk, not also the decompressed JSON as bytes and as a string (#159).
 */
function syncSnapshotSink(): ByteSink<SyncSnapshot> {
  const parser = createJsonStreamParser();
  return {
    push: (chunk) => snapshotJson(() => parser.push(chunk)),
    end: () => validateSyncSnapshot(snapshotJson(() => parser.end())),
  };
}

function snapshotJson<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    throw new SyncCodecError(`Invalid sync snapshot JSON: ${errorText(err)}`);
  }
}

function validateSyncSnapshot(parsed: unknown): SyncSnapshot {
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
