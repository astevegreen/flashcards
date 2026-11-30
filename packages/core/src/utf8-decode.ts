/**
 * Pure-TS UTF-8 decoder (no TextDecoder DOM dependency). Apart from `ids.ts` (which has the
 * encoder) because only imports, backups, packs and sync need it, not the study screen (§8).
 *
 * Decodes like WHATWG `TextDecoder('utf-8')` in replacement mode (BOM kept): each maximal
 * invalid subsequence becomes one U+FFFD and decoding resumes at the byte that broke it, so a
 * bad byte never swallows the newline or JSON after it (D20).
 *
 * Code units collect in a fixed buffer that is turned into a string every few thousand units:
 * appending one character at a time took about 5 s and 2 GB of garbage for a 66 MiB snapshot.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  units ??= new Uint16Array(UNIT_BUFFER + 2);
  const buf = units;
  const parts: string[] = [];
  let n = 0;
  let i = 0;
  while (i < bytes.length) {
    // One step writes at most two code units, so the buffer has room for the next step.
    if (n >= UNIT_BUFFER) {
      parts.push(unitsText(buf, n));
      n = 0;
    }
    const b = bytes[i++] ?? 0;
    if (b < 0x80) {
      buf[n++] = b;
      continue;
    }
    const lead = leadByte(b);
    if (!lead) {
      buf[n++] = 0xfffd;
      continue;
    }
    let [needed, cp, lower, upper] = lead;
    while (needed > 0) {
      const c = bytes[i];
      // Not a valid continuation: the partial sequence is replaced and `c` is read again.
      if (c === undefined || c < lower || c > upper) break;
      cp = (cp << 6) | (c & 0x3f);
      i += 1;
      needed -= 1;
      lower = 0x80;
      upper = 0xbf;
    }
    if (needed !== 0) {
      buf[n++] = 0xfffd;
    } else if (cp > 0xffff) {
      buf[n++] = 0xd800 + ((cp - 0x10000) >> 10);
      buf[n++] = 0xdc00 + ((cp - 0x10000) & 0x3ff);
    } else {
      buf[n++] = cp;
    }
  }
  const last = unitsText(buf, n);
  if (parts.length === 0) return last;
  parts.push(last);
  return parts.join('');
}

/** Code units per `String.fromCharCode` call: well under any engine's argument limit. */
const UNIT_BUFFER = 4096;

/**
 * The code unit buffer, shared by every call: decoding is synchronous, so no two calls use it at
 * once, and a snapshot's many short strings don't each allocate one (#159).
 */
let units: Uint16Array | undefined;

function unitsText(buf: Uint16Array, n: number): string {
  if (n === 0) return '';
  // `apply` takes the typed array as is; spreading it walks an iterator, several times slower.
  return String.fromCharCode.apply(null, buf.subarray(0, n) as unknown as number[]);
}

/**
 * For a valid lead byte: the continuation bytes it needs, its payload bits, and the range the
 * first continuation must fall in (which rules out overlong forms, surrogates and > U+10FFFF).
 */
function leadByte(b: number): [number, number, number, number] | null {
  if (b >= 0xc2 && b <= 0xdf) return [1, b & 0x1f, 0x80, 0xbf];
  if (b >= 0xe0 && b <= 0xef) {
    return [2, b & 0x0f, b === 0xe0 ? 0xa0 : 0x80, b === 0xed ? 0x9f : 0xbf];
  }
  if (b >= 0xf0 && b <= 0xf4) {
    return [3, b & 0x07, b === 0xf0 ? 0x90 : 0x80, b === 0xf4 ? 0x8f : 0xbf];
  }
  return null;
}
