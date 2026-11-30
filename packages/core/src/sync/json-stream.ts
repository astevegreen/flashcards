import { decodeUtf8 } from '../utf8-decode.ts';

/**
 * An incremental JSON parser over UTF-8 bytes, so a sync snapshot is parsed as it decompresses
 * and the decompressed JSON is never held whole, neither as bytes nor as a string (#159).
 *
 * It returns what `JSON.parse(decodeUtf8(bytes))` returns, key order and `-0` included, and
 * refuses what that refuses. That holds because every byte JSON gives meaning to (quotes,
 * backslashes, brackets, digits, whitespace) is ASCII, which `decodeUtf8` never takes as part of a
 * multi-byte sequence: decoding the bytes between two of them on their own gives the same text as
 * decoding the whole file. A byte of 0x80 or above outside a string is an error either way.
 *
 * It keeps its own stack instead of recursing, so deep nesting can't overflow the call stack.
 */
export interface JsonStreamParser {
  /** Parses the next bytes. Throws a `SyntaxError` as soon as they can't be JSON. */
  push(bytes: Uint8Array): void;
  /** The parsed value, once the input has ended. Throws a `SyntaxError` if it ended early. */
  end(): unknown;
}

export function createJsonStreamParser(): JsonStreamParser {
  return new Parser();
}

const S = {
  /** A value: after `:`, after `,` in an array, or at the start. */
  Value: 0,
  /** After `[`: a value or `]`. */
  ArrayFirst: 1,
  /** After `{`: a key or `}`. */
  ObjectFirst: 2,
  /** After `,` in an object: a key. */
  Key: 3,
  Colon: 4,
  /** After a value inside a container: `,` or the closing bracket. */
  After: 5,
  String: 6,
  Escape: 7,
  Unicode: 8,
  Number: 9,
  Literal: 10,
  /** The top-level value is complete: only whitespace may follow. */
  Done: 11,
} as const;
type S = (typeof S)[keyof typeof S];

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const ESCAPES: Readonly<Record<number, string>> = {
  0x22: '"',
  0x5c: '\\',
  0x2f: '/',
  0x62: '\b',
  0x66: '\f',
  0x6e: '\n',
  0x72: '\r',
  0x74: '\t',
};
const LITERALS: Readonly<Record<number, readonly [string, unknown]>> = {
  0x74: ['true', true],
  0x66: ['false', false],
  0x6e: ['null', null],
};

function isWhitespace(b: number): boolean {
  return b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;
}

function isNumberByte(b: number): boolean {
  return (
    (b >= 0x30 && b <= 0x39) || b === 0x2d || b === 0x2b || b === 0x2e || b === 0x65 || b === 0x45
  );
}

function hexValue(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  const lower = b | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : -1;
}

/** Bytes per `String.fromCharCode` call: well under any engine's argument limit (~65k in JSC). */
const LATIN1_SLICE = 4096;

/**
 * Text of ASCII-only bytes of any length (a string or a number run), turned into text a slice at
 * a time so a long run can't pass the engine's argument limit and throw a `RangeError`.
 */
function latin1(bytes: Uint8Array): string {
  if (bytes.byteLength <= LATIN1_SLICE) {
    return String.fromCharCode.apply(null, bytes as unknown as number[]);
  }
  const parts: string[] = [];
  for (let at = 0; at < bytes.byteLength; at += LATIN1_SLICE) {
    parts.push(latin1(bytes.subarray(at, at + LATIN1_SLICE)));
  }
  return parts.join('');
}

const CACHE_SLOTS = 4096; // A power of two.
const CACHE_MAX_BYTES = 32;

/**
 * Text for short strings, remembered by their bytes. A snapshot repeats the same keys (and many
 * values) in every card, note and review, and turning bytes into a string costs far more than
 * hashing and comparing a few bytes. Slots hold their bytes in one flat array, so a miss allocates
 * nothing but the new string.
 */
class StringCache {
  private readonly bytes = new Uint8Array(CACHE_SLOTS * CACHE_MAX_BYTES);
  private readonly lengths = new Int8Array(CACHE_SLOTS).fill(-1);
  private readonly texts: string[] = new Array<string>(CACHE_SLOTS).fill('');

  text(span: Uint8Array): string {
    const n = span.byteLength;
    if (n > CACHE_MAX_BYTES) return textOf(span);
    let hash = 0x811c9dc5;
    for (let k = 0; k < n; k++) hash = Math.imul(hash ^ (span[k] ?? 0), 0x01000193);
    const slot = (hash ^ n) & (CACHE_SLOTS - 1);
    const at = slot * CACHE_MAX_BYTES;
    if (this.lengths[slot] === n) {
      let k = 0;
      while (k < n && this.bytes[at + k] === span[k]) k++;
      if (k === n) return this.texts[slot] ?? '';
    }
    const text = textOf(span);
    this.bytes.set(span, at);
    this.lengths[slot] = n;
    this.texts[slot] = text;
    return text;
  }
}

/** `decodeUtf8(span)`, with a shortcut for ASCII. */
function textOf(span: Uint8Array): string {
  for (const b of span) if (b >= 0x80) return decodeUtf8(span);
  return latin1(span);
}

type Container = Record<string, unknown> | unknown[];

class Parser implements JsonStreamParser {
  private state: S = S.Value;
  private readonly containers: Container[] = [];
  /** The key being filled at each depth (unused for arrays). */
  private readonly keys: string[] = [];
  private root: unknown = undefined;
  /** Bytes consumed before the current chunk, for error positions. */
  private offset = 0;

  // The string being read.
  private isKey = false;
  private readonly parts: string[] = [];
  /** Raw string bytes carried over from earlier chunks, not yet decoded. */
  private raw = new Uint8Array(256);
  private rawLength = 0;
  private readonly strings = new StringCache();
  private hex = 0;
  private hexDigits = 0;

  // The number or literal being read.
  private numberText = '';
  private literal = '';
  private literalValue: unknown = null;
  private literalIndex = 0;

  push(bytes: Uint8Array): void {
    const n = bytes.byteLength;
    let i = 0;
    while (i < n) {
      if (this.state === S.String) {
        i = this.readString(bytes, i);
      } else if (this.state === S.Number) {
        i = this.readNumber(bytes, i);
      } else {
        this.readByte(bytes[i] ?? 0, this.offset + i);
        i++;
      }
    }
    this.offset += n;
  }

  end(): unknown {
    if (this.state === S.Number) this.finishNumber(this.offset);
    if (this.state !== S.Done) throw new SyntaxError('Unexpected end of JSON input');
    return this.root;
  }

  /** One byte in any state but `String` and `Number`. */
  private readByte(b: number, at: number): void {
    switch (this.state) {
      case S.Escape:
        return this.readEscape(b, at);
      case S.Unicode:
        return this.readHexDigit(b, at);
      case S.Literal:
        if (b !== this.literal.charCodeAt(this.literalIndex)) this.fail(at);
        if (++this.literalIndex === this.literal.length) this.emit(this.literalValue);
        return;
      default:
        if (!isWhitespace(b)) this.structural(b, at);
    }
  }

  /**
   * Reads number bytes from `i`. Returns where they stopped: the byte there is read again, in
   * `After` or `Done`, once the number is complete.
   */
  private readNumber(bytes: Uint8Array, i: number): number {
    const n = bytes.byteLength;
    let end = i;
    while (end < n && isNumberByte(bytes[end] ?? 0)) end++;
    this.numberText += latin1(bytes.subarray(i, end));
    if (end < n) this.finishNumber(this.offset + end);
    return end;
  }

  private fail(at: number): never {
    throw new SyntaxError(`Unexpected token in JSON at byte ${at}`);
  }

  /** A non-whitespace byte outside strings, numbers and literals. */
  private structural(b: number, at: number): void {
    switch (this.state) {
      case S.ObjectFirst:
        if (b === 0x7d) return this.close(at);
        return this.startKey(b, at);
      case S.Key:
        return this.startKey(b, at);
      case S.Colon:
        if (b !== 0x3a) this.fail(at);
        this.state = S.Value;
        return;
      case S.After:
        return this.afterValue(b, at);
      case S.ArrayFirst:
        if (b === 0x5d) return this.close(at);
        return this.startValue(b, at);
      case S.Value:
        return this.startValue(b, at);
      default:
        this.fail(at);
    }
  }

  private startKey(b: number, at: number): void {
    if (b !== QUOTE) this.fail(at);
    this.startString(true);
  }

  private startValue(b: number, at: number): void {
    if (b === QUOTE) return this.startString(false);
    if (b === 0x7b) return this.open({}, S.ObjectFirst);
    if (b === 0x5b) return this.open([], S.ArrayFirst);
    if (b === 0x2d || (b >= 0x30 && b <= 0x39)) {
      this.numberText = String.fromCharCode(b);
      this.state = S.Number;
      return;
    }
    const literal = LITERALS[b];
    if (!literal) this.fail(at);
    [this.literal, this.literalValue] = literal;
    this.literalIndex = 1;
    this.state = S.Literal;
  }

  private afterValue(b: number, at: number): void {
    const top = this.containers[this.containers.length - 1];
    const isArray = Array.isArray(top);
    if (b === 0x2c) {
      this.state = isArray ? S.Value : S.Key;
    } else if (b === (isArray ? 0x5d : 0x7d)) {
      this.close(at);
    } else {
      this.fail(at);
    }
  }

  private open(container: Container, state: S): void {
    this.containers.push(container);
    this.keys.push('');
    this.state = state;
  }

  private close(at: number): void {
    const container = this.containers.pop();
    this.keys.pop();
    if (container === undefined) this.fail(at);
    this.emit(container);
  }

  /** Adds a complete value to its container, or makes it the result at the top level. */
  private emit(value: unknown): void {
    const depth = this.containers.length;
    if (depth === 0) {
      this.root = value;
      this.state = S.Done;
      return;
    }
    const top = this.containers[depth - 1];
    if (Array.isArray(top)) {
      top.push(value);
    } else if (top) {
      const key = this.keys[depth - 1] ?? '';
      if (key === '__proto__') {
        // `JSON.parse` makes an own property; assigning would set the prototype instead.
        Object.defineProperty(top, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        top[key] = value;
      }
    }
    this.state = S.After;
  }

  private finishNumber(at: number): void {
    if (!NUMBER_RE.test(this.numberText)) this.fail(at);
    this.emit(Number(this.numberText));
  }

  private startString(isKey: boolean): void {
    this.isKey = isKey;
    this.parts.length = 0;
    this.rawLength = 0;
    this.state = S.String;
  }

  /** Reads string bytes from `i` up to the closing quote, an escape, or the chunk's end. */
  private readString(bytes: Uint8Array, i: number): number {
    const n = bytes.byteLength;
    let end = i;
    let b = 0;
    while (end < n) {
      b = bytes[end] ?? 0;
      if (b === QUOTE || b === BACKSLASH) break;
      if (b < 0x20) this.fail(this.offset + end);
      end++;
    }
    if (end === n) {
      this.keepRaw(bytes.subarray(i, end));
      return end;
    }
    if (b === BACKSLASH) {
      this.flushRaw(bytes.subarray(i, end));
      this.state = S.Escape;
      return end + 1;
    }
    let text: string;
    if (this.parts.length === 0 && this.rawLength === 0) {
      text = this.strings.text(bytes.subarray(i, end));
    } else {
      this.flushRaw(bytes.subarray(i, end));
      text = this.parts.join('');
      this.parts.length = 0;
    }
    if (this.isKey) {
      this.keys[this.keys.length - 1] = text;
      this.state = S.Colon;
    } else {
      this.emit(text);
    }
    return end + 1;
  }

  /** Carries string bytes over to the next chunk: a UTF-8 sequence may continue there. */
  private keepRaw(span: Uint8Array): void {
    const needed = this.rawLength + span.byteLength;
    if (needed > this.raw.byteLength) {
      const grown = new Uint8Array(Math.max(needed, this.raw.byteLength * 2));
      grown.set(this.raw.subarray(0, this.rawLength));
      this.raw = grown;
    }
    this.raw.set(span, this.rawLength);
    this.rawLength = needed;
  }

  /** Decodes the carried-over bytes plus `span`, which ends at an ASCII byte. */
  private flushRaw(span: Uint8Array): void {
    if (this.rawLength > 0) {
      this.keepRaw(span);
      this.parts.push(decodeUtf8(this.raw.subarray(0, this.rawLength)));
      this.rawLength = 0;
    } else if (span.byteLength > 0) {
      this.parts.push(decodeUtf8(span));
    }
  }

  private readEscape(b: number, at: number): void {
    if (b === 0x75) {
      this.hex = 0;
      this.hexDigits = 0;
      this.state = S.Unicode;
      return;
    }
    const text = ESCAPES[b];
    if (text === undefined) this.fail(at);
    this.parts.push(text);
    this.state = S.String;
  }

  private readHexDigit(b: number, at: number): void {
    const digit = hexValue(b);
    if (digit < 0) this.fail(at);
    this.hex = this.hex * 16 + digit;
    if (++this.hexDigits === 4) {
      this.parts.push(String.fromCharCode(this.hex));
      this.state = S.String;
    }
  }
}
