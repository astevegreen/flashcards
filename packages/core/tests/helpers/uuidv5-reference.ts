/**
 * Test oracle: a verbatim copy of `uuidv5` / `deriveCardId` (and the helpers they use) from
 * `packages/core/src/ids.ts` at 1926ffa, before the scratch-buffer rewrite. Card and note ids are
 * stored in every event, so the current code must keep returning exactly these ids. Do not edit.
 */
import { FLASH_NAMESPACE_UUID } from '../../src/ids.ts';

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

function uuidToBytes(uuid: string): Uint8Array {
  const clean = uuid.replace(/-/g, '').toLowerCase();
  if (clean.length !== 32 || !/^[0-9a-f]{32}$/.test(clean)) {
    throw new Error(`Invalid UUID: ${uuid}`);
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function encodeUtf8(str: string): Uint8Array {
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

function sha1(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[len] = 0x80;

  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Int32Array(80);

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

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setInt32(0, h0, false);
  outView.setInt32(4, h1, false);
  outView.setInt32(8, h2, false);
  outView.setInt32(12, h3, false);
  outView.setInt32(16, h4, false);
  return out;
}

export function referenceUuidv5(namespace: string, name: string): string {
  const nsBytes = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(namespace)
    ? uuidToBytes(namespace)
    : uuidToBytes(referenceUuidv5(FLASH_NAMESPACE_UUID, namespace));
  const nameBytes = encodeUtf8(name);
  const combined = new Uint8Array(nsBytes.length + nameBytes.length);
  combined.set(nsBytes, 0);
  combined.set(nameBytes, nsBytes.length);

  const hash = sha1(combined);
  const bytes = hash.slice(0, 16);
  // Set version 5 (0101)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  // Set variant RFC 4122 (10xx)
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return bytesToUuid(bytes);
}

export function referenceDeriveCardId(noteId: string, layoutId: string, variant = 0): string {
  return referenceUuidv5(noteId, `${layoutId}:${variant}`);
}
