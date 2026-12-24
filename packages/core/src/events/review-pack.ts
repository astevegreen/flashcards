/**
 * The review history of a local snapshot as typed-array columns (perf plan item 1b).
 *
 * Reviews are over two thirds of a snapshot when stored as objects: every record repeats its key
 * names and card id, and spells out a uuid and an HLC. Here a review is one row of fixed-width
 * columns, grouped by card, so IndexedDB copies a few buffers instead of rebuilding an object per
 * review, and a card's records are built only when something reads that card (`ReviewLog`).
 *
 * Lossless: a list with any record the columns can't hold exactly (an id that isn't a lowercase
 * uuid, an HLC in another shape, an extra key, a fractional duration) is kept as it is in `raw`.
 * Not kept: the order of a record's keys, which is not state, and the sign of a `-0` (as in JSON).
 *
 * Only for storage on this device: cloud snapshots and backups stay plain JSON.
 */
import { compareCodeUnits } from '../compare.ts';
import type { AnswerMode, ReviewRating, ReviewRecord } from '../model/types.ts';
import type { PackedReviewSource, ReviewLog } from './review-log.ts';

/** Each column's array type. All hold one element per review, except `ids` (16 bytes). */
export const REVIEW_COLUMNS = {
  ids: Uint8Array,
  rating: Uint8Array,
  mode: Uint8Array,
  tzOffset: Int16Array,
  paramsVersion: Uint16Array,
  hlcCounter: Uint16Array,
  hlcDevice: Uint16Array,
  durationMs: Uint32Array,
  reviewedAt: Float64Array,
  dueAt: Float64Array,
  hlcWall: Float64Array,
} as const;

export type ReviewColumns = {
  [K in keyof typeof REVIEW_COLUMNS]: InstanceType<(typeof REVIEW_COLUMNS)[K]>;
};

export const REVIEW_COLUMN_NAMES = Object.keys(REVIEW_COLUMNS) as (keyof ReviewColumns)[];

const ID_BYTES = 16;
const widthOf = (name: keyof ReviewColumns) => (name === 'ids' ? ID_BYTES : 1);

/** Structured-cloneable. Never changed once built: hydrated logs share it. */
export interface PackedReviews {
  /** Every card with a review, sorted. */
  cardIds: string[];
  /** How many of the columns' rows each card has, in order (0 for one in `raw`). */
  counts: number[];
  columns: ReviewColumns;
  /** What `columns.mode` and `columns.hlcDevice` index. */
  modes: string[];
  devices: string[];
  /** The rows with a typed answer, ascending, and those answers. */
  typedRows: number[];
  typedAnswers: string[];
  /** `[index in cardIds, list]` of each card kept as plain records. */
  raw: [card: number, list: ReviewRecord[]][];
}

const HEX_VALUE = new Uint8Array(128).fill(255);
for (let i = 0; i < 16; i++) HEX_VALUE[i.toString(16).codePointAt(0) ?? 0] = i;
const HEX_BYTE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/** The lowercase hex digits of `text` from `start` to `end`, or -1 when one isn't. */
function parseHex(text: string, start: number, end: number): number {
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
function writeUuid(id: string, out: Uint8Array, offset: number): boolean {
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

function readUuid(ids: Uint8Array, offset: number): string {
  let id = '';
  for (let i = 0; i < ID_BYTES; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) id += '-';
    id += HEX_BYTE[ids[offset + i] ?? 0] ?? '';
  }
  return id;
}

/** The first index in ascending `rows` that is not below `row`. */
function lowerBound(rows: ArrayLike<number>, row: number): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((rows[mid] ?? 0) < row) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function createColumns(rows: number): ReviewColumns {
  return Object.fromEntries(
    REVIEW_COLUMN_NAMES.map((name) => [name, new REVIEW_COLUMNS[name](rows * widthOf(name))]),
  ) as unknown as ReviewColumns;
}

const isInt = (value: unknown, min: number, max: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

/** Strings by index, up to what the column that holds the index can count. */
class Dictionary {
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

class ReviewPacker {
  private readonly columns: ReviewColumns;
  private readonly modes: Dictionary;
  private readonly devices: Dictionary;
  private readonly typedRows: number[] = [];
  private readonly typedAnswers: string[] = [];
  private rows = 0;

  /** Starts from the dictionaries of `source`, so rows copied from it keep their indexes. */
  constructor(rows: number, source: PackedReviews | undefined) {
    this.columns = createColumns(rows);
    this.modes = new Dictionary(source?.modes ?? [], 1 << 8);
    this.devices = new Dictionary(source?.devices ?? [], 1 << 16);
  }

  /** Copies the rows `from` up to `to` of `source` as they are. */
  copyRows(source: PackedReviews, from: number, to: number): void {
    for (const name of REVIEW_COLUMN_NAMES) {
      const width = widthOf(name);
      const rows = source.columns[name].subarray(from * width, to * width);
      this.columns[name].set(rows, this.rows * width);
    }
    const shift = this.rows - from;
    for (let i = lowerBound(source.typedRows, from); i < source.typedRows.length; i++) {
      const row = source.typedRows[i] ?? 0;
      if (row >= to) break;
      this.typedRows.push(row + shift);
      this.typedAnswers.push(source.typedAnswers[i] ?? '');
    }
    this.rows += to - from;
  }

  /** Adds a card's records; false, with nothing added, when a column can't hold one exactly. */
  addList(cardId: string, list: readonly ReviewRecord[]): boolean {
    const rows = this.rows;
    const typed = this.typedRows.length;
    for (const review of list) {
      if (this.addRecord(cardId, review)) continue;
      this.rows = rows;
      this.typedRows.length = typed;
      this.typedAnswers.length = typed;
      return false;
    }
    return true;
  }

  private addRecord(cardId: string, r: ReviewRecord): boolean {
    const c = this.columns;
    const row = this.rows;
    const typed = r.typed_answer !== undefined;
    if (Object.keys(r).length !== (typed ? 11 : 10) || r.card_id !== cardId) return false;
    if (typed && typeof r.typed_answer !== 'string') return false;
    if (typeof r.reviewed_at !== 'number' || typeof r.resulting_due_at !== 'number') return false;
    if (!isInt(r.rating, 0, 0xff) || !isInt(r.tz_offset, -0x8000, 0x7fff)) return false;
    if (!isInt(r.duration_ms, 0, 0xffffffff)) return false;
    if (!isInt(r.fsrs_params_version, 0, 0xffff)) return false;
    if (typeof r.hlc !== 'string' || r.hlc[12] !== '-' || r.hlc[17] !== '-') return false;
    const wall = parseHex(r.hlc, 0, 12);
    const counter = parseHex(r.hlc, 13, 17);
    if (wall < 0 || counter < 0 || !writeUuid(r.review_id, c.ids, row * ID_BYTES)) return false;
    const mode = this.modes.indexOf(r.answer_mode);
    const device = this.devices.indexOf(r.hlc.slice(18));
    if (mode < 0 || device < 0) return false;
    c.rating[row] = r.rating;
    c.mode[row] = mode;
    c.tzOffset[row] = r.tz_offset;
    c.paramsVersion[row] = r.fsrs_params_version;
    c.hlcCounter[row] = counter;
    c.hlcDevice[row] = device;
    c.durationMs[row] = r.duration_ms;
    c.reviewedAt[row] = r.reviewed_at;
    c.dueAt[row] = r.resulting_due_at;
    c.hlcWall[row] = wall;
    if (r.typed_answer !== undefined) {
      this.typedRows.push(row);
      this.typedAnswers.push(r.typed_answer);
    }
    this.rows += 1;
    return true;
  }

  finish(cardIds: string[], counts: number[], raw: PackedReviews['raw']): PackedReviews {
    const columns = Object.fromEntries(
      REVIEW_COLUMN_NAMES.map((name) => {
        const column = this.columns[name];
        const length = this.rows * widthOf(name);
        // A copy, not a view: a stored view takes its whole buffer with it.
        return [name, column.length === length ? column : column.slice(0, length)];
      }),
    ) as unknown as ReviewColumns;
    return {
      cardIds,
      counts,
      columns,
      modes: this.modes.values,
      devices: this.devices.values,
      typedRows: this.typedRows,
      typedAnswers: this.typedAnswers,
      raw,
    };
  }
}

/** The cards of `log` with a review, by id, each with its list or its row in `source`. */
function cardsToPack(log: ReviewLog, source: PackedReviewRows | undefined) {
  const cards: [cardId: string, held: ReviewRecord[] | number][] = [];
  let total = 0;
  for (const cardId of log.keys()) {
    // Rows of a source this module didn't make are read like any list.
    const held = source ? log.held(cardId) : log.copyOf(cardId);
    const count = typeof held === 'number' ? (source?.countAt(held) ?? 0) : (held?.length ?? 0);
    if (held === undefined || count === 0) continue;
    cards.push([cardId, held]);
    total += count;
  }
  cards.sort((a, b) => compareCodeUnits(a[0], b[0]));
  return { cards, total };
}

/**
 * Packs every review of `log`, cards sorted by id. The rows of cards nothing has read since
 * hydration are copied as they are, so after a study session only the studied cards are encoded.
 */
export function packReviews(log: ReviewLog): PackedReviews {
  const source = log.packed instanceof PackedReviewRows ? log.packed : undefined;
  const { cards, total } = cardsToPack(log, source);
  const packer = new ReviewPacker(total, source?.packed);
  const counts: number[] = [];
  const raw: PackedReviews['raw'] = [];
  // Untouched cards next to each other in the source are copied in one go.
  let from = 0;
  let to = 0;
  const copyPending = () => {
    if (source && to > from) packer.copyRows(source.packed, from, to);
    from = to = 0;
  };
  for (const [cardId, held] of cards) {
    if (typeof held === 'number') {
      const start = source?.startOf(held) ?? 0;
      const count = source?.countAt(held) ?? 0;
      if (start !== to || to === from) {
        copyPending();
        from = start;
      }
      to = start + count;
      counts.push(count);
      continue;
    }
    copyPending();
    if (packer.addList(cardId, held)) {
      counts.push(held.length);
    } else {
      raw.push([counts.length, held.map((r) => ({ ...r }))]);
      counts.push(0);
    }
  }
  copyPending();
  return packer.finish(
    cards.map(([cardId]) => cardId),
    counts,
    raw,
  );
}

/**
 * Whether every part of `packed` is there, its counts and plain lists are well formed, and the
 * parts agree on how many reviews there are.
 */
export function packedReviewsIntact(packed: PackedReviews): boolean {
  const { cardIds, counts, columns, typedRows, typedAnswers, raw } = packed;
  const lists = [cardIds, counts, packed.modes, packed.devices, typedRows, typedAnswers, raw];
  if (!lists.every(Array.isArray) || counts.length !== cardIds.length) return false;
  if (typedRows.length !== typedAnswers.length || !columns) return false;
  if (!counts.every((n) => isInt(n, 0, 0xffffffff))) return false;
  const isRaw = (entry: unknown) =>
    Array.isArray(entry) && isInt(entry[0], 0, cardIds.length - 1) && Array.isArray(entry[1]);
  if (!raw.every(isRaw)) return false;
  const rows = counts.reduce((sum, n) => sum + n, 0);
  return REVIEW_COLUMN_NAMES.every(
    (name) =>
      columns[name] instanceof REVIEW_COLUMNS[name] &&
      columns[name].length === rows * widthOf(name),
  );
}

/** Reads `PackedReviews` a card at a time, and finds the card of a review by the review's id. */
export class PackedReviewRows implements PackedReviewSource {
  readonly packed: PackedReviews;
  /** The first row of each card, then the row count. */
  private readonly starts: Uint32Array;
  /** Open-addressed hash table of row + 1 by review id (0: empty), built at the first lookup. */
  private table: Uint32Array | undefined;
  private readonly wanted = new Uint8Array(ID_BYTES);

  constructor(packed: PackedReviews) {
    this.packed = packed;
    this.starts = new Uint32Array(packed.counts.length + 1);
    let row = 0;
    packed.counts.forEach((count, card) => {
      row += count;
      this.starts[card + 1] = row;
    });
  }

  get cardIds(): readonly string[] {
    return this.packed.cardIds;
  }

  startOf(card: number): number {
    return this.starts[card] ?? 0;
  }

  countAt(card: number): number {
    return this.packed.counts[card] ?? 0;
  }

  latestAt(card: number): number {
    const { reviewedAt } = this.packed.columns;
    let latest = 0;
    for (let row = this.startOf(card); row < this.startOf(card + 1); row++) {
      latest = Math.max(latest, reviewedAt[row] ?? 0);
    }
    return latest;
  }

  read(card: number): ReviewRecord[] {
    const { cardIds, columns: c, modes, devices, typedRows, typedAnswers } = this.packed;
    const cardId = cardIds[card] ?? '';
    const start = this.startOf(card);
    const end = this.startOf(card + 1);
    let typed = lowerBound(typedRows, start);
    const list: ReviewRecord[] = [];
    for (let row = start; row < end; row++) {
      const wall = (c.hlcWall[row] ?? 0).toString(16).padStart(12, '0');
      const counter = (c.hlcCounter[row] ?? 0).toString(16).padStart(4, '0');
      // Keys in the order `applyReviewRecorded` writes them.
      const record: ReviewRecord = {
        review_id: readUuid(c.ids, row * ID_BYTES),
        card_id: cardId,
        rating: (c.rating[row] ?? 0) as ReviewRating,
        reviewed_at: c.reviewedAt[row] ?? 0,
        tz_offset: c.tzOffset[row] ?? 0,
        duration_ms: c.durationMs[row] ?? 0,
        answer_mode: (modes[c.mode[row] ?? 0] ?? 'flip') as AnswerMode,
        fsrs_params_version: c.paramsVersion[row] ?? 0,
        resulting_due_at: c.dueAt[row] ?? 0,
        hlc: `${wall}-${counter}-${devices[c.hlcDevice[row] ?? 0] ?? ''}`,
      };
      if (typedRows[typed] === row) record.typed_answer = typedAnswers[typed++] ?? '';
      list.push(record);
    }
    return list;
  }

  /** The card a packed review belongs to (the last one listed, should an id repeat). */
  cardOfReview(reviewId: string): string | undefined {
    if (!writeUuid(reviewId, this.wanted, 0)) return undefined;
    this.table ??= this.buildTable();
    const row = (this.table[this.slotOf(this.table, this.wanted, 0)] ?? 0) - 1;
    if (row < 0) return undefined;
    // The last card that starts at or before the row; one without rows starts where the next does.
    return this.packed.cardIds[lowerBound(this.starts, row + 1) - 1];
  }

  /** ~1 ms per 50k reviews. At most half full, so a search always ends at an empty slot. */
  private buildTable(): Uint32Array {
    const { ids } = this.packed.columns;
    const rows = ids.length / ID_BYTES;
    let size = 16;
    while (size < rows * 2) size *= 2;
    const table = new Uint32Array(size);
    for (let row = 0; row < rows; row++) table[this.slotOf(table, ids, row * ID_BYTES)] = row + 1;
    return table;
  }

  /** The slot that holds the id at `offset` of `bytes`, or the empty one it would go in. */
  private slotOf(table: Uint32Array, bytes: Uint8Array, offset: number): number {
    const { ids } = this.packed.columns;
    let hash = 0;
    for (let i = 0; i < ID_BYTES; i++) hash = Math.imul(hash ^ (bytes[offset + i] ?? 0), 16777619);
    let slot = (hash ^ (hash >>> 15)) & (table.length - 1);
    for (;;) {
      const row = (table[slot] ?? 0) - 1;
      if (row < 0 || sameId(ids, row * ID_BYTES, bytes, offset)) return slot;
      slot = (slot + 1) & (table.length - 1);
    }
  }
}

function sameId(a: Uint8Array, aOffset: number, b: Uint8Array, bOffset: number): boolean {
  for (let i = 0; i < ID_BYTES; i++) if (a[aOffset + i] !== b[bOffset + i]) return false;
  return true;
}

/**
 * `CollectionState.reviewIdToCardId` of a state hydrated from packed reviews: the reviews that
 * came with it are looked up in the id column, so boot builds no entry per review.
 */
export class PackedReviewIndex {
  private readonly added = new Map<string, string>();
  private readonly rows: PackedReviewRows;

  constructor(rows: PackedReviewRows) {
    this.rows = rows;
  }

  get(reviewId: string): string | undefined {
    return this.added.get(reviewId) ?? this.rows.cardOfReview(reviewId);
  }

  has(reviewId: string): boolean {
    return this.get(reviewId) !== undefined;
  }

  set(reviewId: string, cardId: string): this {
    this.added.set(reviewId, cardId);
    return this;
  }
}
