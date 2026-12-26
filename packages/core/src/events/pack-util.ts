/**
 * Shared binary packing primitives for local snapshots (`review-pack.ts`, `card-pack.ts`,
 * `field-hlc-pack.ts`). Imported only from the lazily loaded `@flash/core/snapshot` chunk.
 */

export const ID_BYTES = 16;

const HEX_VALUE = new Uint8Array(128).fill(255);
for (let i = 0; i < 16; i++) HEX_VALUE[i.toString(16).codePointAt(0) ?? 0] = i;
const HEX_BYTE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/** The lowercase hex digits of `text` from `start` to `end`, or -1 when one isn't. */
export function parseHex(text: string, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    const digit = HEX_VALUE[text.codePointAt(i) ?? 255] ?? 255;
    if (digit > 15) return -1;
    value = value * 16 + digit;
  }
  return value;
}

/** Where each byte of a uuid starts in its text. */
const UUID_BYTE_AT = [0, 2, 4, 6, 9, 11, 14, 16, 19, 21, 24, 26, 28, 30, 32, 34] as const;

/** Writes a lowercase uuid's bytes at `offset`; false when `id` isn't one. */
export function writeUuid(id: string, out: Uint8Array, offset: number): boolean {
  if (typeof id !== 'string' || id.length !== 36) return false;
  if (id[8] !== '-' || id[13] !== '-' || id[18] !== '-' || id[23] !== '-') return false;
  for (let i = 0; i < ID_BYTES; i++) {
    const at = UUID_BYTE_AT[i] ?? 0;
    const byte = parseHex(id, at, at + 2);
    if (byte < 0) return false;
    out[offset + i] = byte;
  }
  return true;
}

export function readUuid(ids: Uint8Array, offset: number): string {
  let id = '';
  for (let i = 0; i < ID_BYTES; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) id += '-';
    id += HEX_BYTE[ids[offset + i] ?? 0] ?? '';
  }
  return id;
}

/** Parses a canonical `<12-hex-wall>-<4-hex-counter>-<device>` HLC, or `undefined`. */
export function parseCanonicalHlc(
  hlc: unknown,
): { wall: number; counter: number; device: string } | undefined {
  if (typeof hlc !== 'string' || hlc.length < 18 || hlc[12] !== '-' || hlc[17] !== '-') {
    return undefined;
  }
  const wall = parseHex(hlc, 0, 12);
  const counter = parseHex(hlc, 13, 17);
  if (wall < 0 || counter < 0) return undefined;
  return { wall, counter, device: hlc.slice(18) };
}

export function formatPackedHlc(wall: number, counter: number, device: string): string {
  const w = wall.toString(16).padStart(12, '0');
  const c = counter.toString(16).padStart(4, '0');
  return `${w}-${c}-${device}`;
}

export const isInt = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/**
 * Whether every index in `column` names one of a dictionary's `size` values. A row kept in `raw`
 * leaves its index at 0, so an empty dictionary is right only when all rows are (`rawRows`).
 */
export function indexesFit(column: ArrayLike<number>, size: number, rawRows = 0): boolean {
  if (size === 0) return column.length === rawRows;
  for (let i = 0; i < column.length; i++) {
    if ((column[i] ?? 0) >= size) return false;
  }
  return true;
}

/** Sorts `items` in place only when an adjacent pair is out of order (O(N) when already sorted). */
export function sortIfNeeded<T>(items: T[], compare: (a: T, b: T) => number): T[] {
  for (let i = 1; i < items.length; i++) {
    if (compare(items[i - 1] as T, items[i] as T) > 0) {
      items.sort(compare);
      return items;
    }
  }
  return items;
}

/** Strings by index, up to what the column that holds the index can count. */
export class StringDict {
  readonly values: string[];
  private readonly indexes: Map<string, number>;
  private readonly limit: number;

  constructor(values: readonly string[], limit: number) {
    this.values = [...values];
    this.indexes = new Map(values.map((v, i) => [v, i]));
    this.limit = limit;
  }

  /** The value's index, or -1 when it isn't a string or there is no room for it. */
  indexOf(value: unknown): number {
    if (typeof value !== 'string') return -1;
    const known = this.indexes.get(value);
    if (known !== undefined) return known;
    if (this.values.length >= this.limit) return -1;
    this.indexes.set(value, this.values.length);
    return this.values.push(value) - 1;
  }
}
