/**
 * Pure TypeScript, zero-dependency RFC 4122 UUIDv5 (SHA-1) and RFC 9562 UUIDv7.
 * Strictly avoids DOM/WebCrypto/Node APIs so packages/core remains 100% pure TS
 * and deterministic card/note ID derivation stays synchronous during event replay.
 */

// Custom fixed namespace UUID for deterministic flashcard entity IDs
export const FLASH_NAMESPACE_UUID = '9c5c9c4e-6f12-4b64-a31f-2f2b74c4c101';

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function hexByte(bytes: Uint8Array, index: number): string {
  return HEX[bytes[index] ?? 0] ?? '00';
}

function bytesToUuid(bytes: Uint8Array): string {
  return (
    `${hexByte(bytes, 0)}${hexByte(bytes, 1)}${hexByte(bytes, 2)}${hexByte(bytes, 3)}-` +
    `${hexByte(bytes, 4)}${hexByte(bytes, 5)}-` +
    `${hexByte(bytes, 6)}${hexByte(bytes, 7)}-` +
    `${hexByte(bytes, 8)}${hexByte(bytes, 9)}-` +
    `${hexByte(bytes, 10)}${hexByte(bytes, 11)}${hexByte(bytes, 12)}${hexByte(bytes, 13)}${hexByte(bytes, 14)}${hexByte(bytes, 15)}`
  );
}

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hex digit value of an already-validated `[0-9a-fA-F]` char code. */
function hexNibble(code: number): number {
  return code <= 57 ? code - 48 : (code | 0x20) - 87;
}

/** Writes a canonical (regex-checked) UUID's 16 bytes into `out` at 0, skipping the dashes. */
function parseUuidInto(uuid: string, out: Uint8Array): void {
  let at = 0;
  for (let i = 0; i < 36; i += 2) {
    if (uuid.charCodeAt(i) === 45) i++; // '-' sits at 8, 13, 18 and 23
    out[at++] = (hexNibble(uuid.charCodeAt(i)) << 4) | hexNibble(uuid.charCodeAt(i + 1));
  }
}

/**
 * Pure-TS UTF-8 encoder (no TextEncoder DOM dependency). Writes into one exactly sized buffer: a
 * snapshot is tens of MB, and a JS number array of that many bytes can exhaust a phone's memory
 * (D12). Lone surrogates encode as their own 3-byte sequence, as before.
 */
export function encodeUtf8(str: string): Uint8Array {
  let size = 0;
  // `codePointAt` returns a lone surrogate's own code unit, so it takes the 3-byte branch.
  for (let i = 0; i < str.length; i++) {
    const c = str.codePointAt(i) ?? 0;
    if (c < 0x80) size += 1;
    else if (c < 0x800) size += 2;
    else if (c > 0xffff) {
      size += 4;
      i++;
    } else size += 3;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.codePointAt(i) ?? 0;
    if (c < 0x80) {
      out[at++] = c;
    } else if (c < 0x800) {
      out[at++] = 0xc0 | (c >> 6);
      out[at++] = 0x80 | (c & 0x3f);
    } else if (c > 0xffff) {
      i++;
      out[at++] = 0xf0 | (c >> 18);
      out[at++] = 0x80 | ((c >> 12) & 0x3f);
      out[at++] = 0x80 | ((c >> 6) & 0x3f);
      out[at++] = 0x80 | (c & 0x3f);
    } else {
      out[at++] = 0xe0 | (c >> 12);
      out[at++] = 0x80 | ((c >> 6) & 0x3f);
      out[at++] = 0x80 | (c & 0x3f);
    }
  }
  return out;
}

function rotl(n: number, bits: number): number {
  return (n << bits) | (n >>> (32 - bits));
}

/*
 * Scratch state for `uuidv5`, reused across calls: a full replay derives one card id per card, and
 * allocating a message, a schedule and a digest each time showed up in the profile. Replay is
 * synchronous and nothing here yields, so one set of buffers is enough.
 */
let msg = new Uint8Array(128);
let msgView = new DataView(msg.buffer);
const schedule = new Int32Array(80);
const digest = new Uint8Array(20);
const digestView = new DataView(digest.buffer);

/** UTF-8 bytes of `layout:variant` names; a collection has few layouts, so this stays small. */
const cardNameBytes = new Map<string, Uint8Array>();
const CARD_NAME_CACHE_MAX = 4096;

/**
 * Pure-TS SHA-1 for RFC 4122 UUIDv5 (not used for cryptographic secrecy), over the first `len`
 * bytes of `msg`; it pads `msg` in place and leaves the hash in `digest`.
 */
function sha1Scratch(len: number): void {
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  msg.fill(0, len, paddedLen);
  msg[len] = 0x80;

  const view = msgView;
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = schedule;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl((w[i - 3] ?? 0) ^ (w[i - 8] ?? 0) ^ (w[i - 14] ?? 0) ^ (w[i - 16] ?? 0), 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotl(a, 5) + f + e + k + (w[i] ?? 0)) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  digestView.setInt32(0, h0, false);
  digestView.setInt32(4, h1, false);
  digestView.setInt32(8, h2, false);
  digestView.setInt32(12, h3, false);
  digestView.setInt32(16, h4, false);
}

function uuidv5Bytes(namespace: string, nameBytes: Uint8Array): string {
  // A non-UUID namespace is first hashed; that inner call finishes with the scratch before we start.
  const ns = CANONICAL_UUID.test(namespace) ? namespace : uuidv5(FLASH_NAMESPACE_UUID, namespace);
  const len = 16 + nameBytes.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  if (msg.length < paddedLen) {
    msg = new Uint8Array(paddedLen);
    msgView = new DataView(msg.buffer);
  }
  parseUuidInto(ns, msg);
  msg.set(nameBytes, 16);
  sha1Scratch(len);
  // Set version 5 (0101) and variant RFC 4122 (10xx).
  digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x50;
  digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
  return bytesToUuid(digest);
}

/**
 * RFC 4122 UUIDv5: deterministic UUID from a namespace UUID and UTF-8 name.
 * If `namespace` is not a valid UUID string, it is first hashed under `FLASH_NAMESPACE_UUID`.
 */
export function uuidv5(namespace: string, name: string): string {
  return uuidv5Bytes(namespace, encodeUtf8(name));
}

/** Deterministic card ID per blueprint §2.1: uuidv5(note_id, layout_id, variant). */
export function deriveCardId(noteId: string, layoutId: string, variant = 0): string {
  const name = `${layoutId}:${variant}`;
  let nameBytes = cardNameBytes.get(name);
  if (nameBytes === undefined) {
    if (cardNameBytes.size >= CARD_NAME_CACHE_MAX) cardNameBytes.clear();
    nameBytes = encodeUtf8(name);
    cardNameBytes.set(name, nameBytes);
  }
  return uuidv5Bytes(noteId, nameBytes);
}

/** Deterministic note ID per blueprint §3.1: uuidv5(deck_id, source_key). */
export function deriveNoteId(deckId: string, sourceKey: string): string {
  return uuidv5(deckId, sourceKey);
}

// Monotonic state for UUIDv7
let lastV7Ms = -1;
let lastV7Seq = 0;

function nextRandomByte(): number {
  // Pure JS PRNG fallback; deterministic tests can pass explicit `randomBytes`.
  return Math.floor(Math.random() * 256);
}

/**
 * RFC 9562 UUIDv7: time-ordered monotonic 128-bit UUID.
 */
export function uuidv7(nowMs: number = Date.now(), randomBytes?: Uint8Array): string {
  let ms = Math.max(0, Math.floor(nowMs));
  if (ms === lastV7Ms) {
    lastV7Seq = (lastV7Seq + 1) & 0x0fff;
    if (lastV7Seq === 0) {
      ms += 1;
    }
  } else if (ms < lastV7Ms) {
    ms = lastV7Ms;
    lastV7Seq = (lastV7Seq + 1) & 0x0fff;
    if (lastV7Seq === 0) {
      ms += 1;
    }
  } else {
    lastV7Seq = 0;
  }
  lastV7Ms = ms;

  const bytes = new Uint8Array(16);
  // 48-bit big-endian Unix timestamp in ms
  bytes[0] = Math.floor(ms / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(ms / 0x100000000) & 0xff;
  bytes[2] = (ms >>> 24) & 0xff;
  bytes[3] = (ms >>> 16) & 0xff;
  bytes[4] = (ms >>> 8) & 0xff;
  bytes[5] = ms & 0xff;

  // Version 7 (0111) + 12-bit monotonic sequence in rand_a
  bytes[6] = 0x70 | ((lastV7Seq >>> 8) & 0x0f);
  bytes[7] = lastV7Seq & 0xff;

  // Variant 10xx + 62 random bits
  for (let i = 8; i < 16; i++) {
    bytes[i] = randomBytes ? (randomBytes[i - 8] ?? nextRandomByte()) : nextRandomByte();
  }
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  return bytesToUuid(bytes);
}

/** Reset monotonic state (only useful for deterministic unit tests). */
export function resetUuidv7StateForTesting(): void {
  lastV7Ms = -1;
  lastV7Seq = 0;
}
