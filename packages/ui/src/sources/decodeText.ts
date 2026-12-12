import { TEXT_ENCODING_MESSAGE } from '@flash/core/import-detect';

/**
 * Strict text decoding for CSV/TSV files the user brings or links (UIB-01, LE-04). A UTF-16 file
 * (Excel's "Unicode text") is read by its byte order mark; anything else must be valid UTF-8. A
 * file in a legacy code page (Shift_JIS, CP949, GBK, cp1252, ...) is refused with
 * `TEXT_ENCODING_MESSAGE` instead of turning into U+FFFD notes. `TextDecoder` stays here in the
 * UI: `packages/core` has no DOM lib.
 */

export type TextFileEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

export interface DecodedText {
  /** The text, without its byte order mark. */
  text: string;
  encoding: TextFileEncoding;
  /** The file started with a byte order mark. */
  bom: boolean;
  /** The file's line ending, from its first line break (`\n` when it has none). */
  lineEnding: '\n' | '\r\n';
}

export type DecodeTextResult = ({ ok: true } & DecodedText) | { ok: false; message: string };

const BOMS: ReadonlyArray<{ bytes: readonly number[]; encoding: TextFileEncoding }> = [
  { bytes: [0xef, 0xbb, 0xbf], encoding: 'utf-8' },
  { bytes: [0xff, 0xfe], encoding: 'utf-16le' },
  { bytes: [0xfe, 0xff], encoding: 'utf-16be' },
];

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((b, i) => bytes[i] === b);
}

function lineEndingOf(text: string): '\n' | '\r\n' {
  const lf = text.indexOf('\n');
  return lf > 0 && text[lf - 1] === '\r' ? '\r\n' : '\n';
}

/** The refusal shown for a file that is neither UTF-8 nor UTF-16 with a byte order mark. */
export function textEncodingMessage(fileName: string): string {
  return `"${fileName}": ${TEXT_ENCODING_MESSAGE}`;
}

/** Decodes a text file strictly; `ok: false` (with the message naming `fileName`) when it isn't. */
export function decodeText(bytes: Uint8Array, fileName: string): DecodeTextResult {
  const bom = BOMS.find((b) => startsWith(bytes, b.bytes));
  const encoding = bom?.encoding ?? 'utf-8';
  const body = bom ? bytes.subarray(bom.bytes.length) : bytes;
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    return { ok: false, message: textEncodingMessage(fileName) };
  }
  // A UTF-16 file without its byte order mark that holds only ASCII is valid UTF-8, full of
  // U+0000. No text file holds NUL (core's import detection says so too): refuse it the same way.
  if (text.includes('\u0000')) return { ok: false, message: textEncodingMessage(fileName) };
  return { ok: true, text, encoding, bom: bom !== undefined, lineEnding: lineEndingOf(text) };
}

/** `decodeText`, throwing an `Error` with the message when the file can't be read. */
export function decodeTextOrThrow(bytes: Uint8Array, fileName: string): DecodedText {
  const res = decodeText(bytes, fileName);
  if (!res.ok) throw new Error(res.message);
  return { text: res.text, encoding: res.encoding, bom: res.bom, lineEnding: res.lineEnding };
}
