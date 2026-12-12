/** Byte fixtures for the strict text decoding tests (UIB-01). */

/** `text` as UTF-16 with its byte order mark. */
export function utf16Bytes(text: string, order: 'le' | 'be'): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out.set(order === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]);
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    out[order === 'le' ? 2 + i * 2 : 3 + i * 2] = unit & 0xff;
    out[order === 'le' ? 3 + i * 2 : 2 + i * 2] = unit >> 8;
  }
  return out;
}

/** "日本語,意味\r\n" in Shift_JIS. */
export const SHIFT_JIS_BYTES = new Uint8Array([
  0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x2c, 0x88, 0xd3, 0x96, 0xa1, 0x0d, 0x0a,
]);

/** "Front,Back\ncafé,coffee\n" in Windows-1252. */
export const CP1252_BYTES = new Uint8Array([
  ...new TextEncoder().encode('Front,Back\ncaf'),
  0xe9,
  ...new TextEncoder().encode(',coffee\n'),
]);

/** `text` as UTF-8 after a byte order mark. */
export function utf8BomBytes(text: string): Uint8Array {
  return new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
}
