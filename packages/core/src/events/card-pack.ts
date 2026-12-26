/**
 * The cards of a local snapshot as typed-array columns (perf plan item 6).
 *
 * Canonical cards (lowercase UUID `id` / `note_id`, bounded dictionaries and ints, standard keys)
 * store their fields in fixed-width typed arrays, cutting structured-clone and Capacitor SQLite
 * chunk size roughly 3x. Any non-canonical card falls back losslessly to `raw`.
 */
import { compareCodeUnits } from '../compare.ts';
import type { Card, CardLearningState, CardScheduleState } from '../model/types.ts';
import {
  ID_BYTES,
  StringDict,
  indexesFit,
  isInt,
  readUuid,
  sortIfNeeded,
  writeUuid,
} from './pack-util.ts';

const SCHEDULE_STRIDE = 8;

const FLAG_LAST_REVIEW = 1;
const FLAG_LAST_AT = 2;
const FLAG_LAST_TZ = 4;
const FLAG_EMPTY = 8;
const FLAG_SCHED_VERSION = 16;

/** Each column's typed-array constructor. */
export const CARD_COLUMNS = {
  ids: Uint8Array,
  noteIds: Uint8Array,
  deck: Uint16Array,
  layout: Uint16Array,
  variant: Uint16Array,
  schedule: Float64Array,
  lastReview: Float64Array,
  lastAt: Float64Array,
  lastTz: Int16Array,
  schedVersion: Uint16Array,
  flags: Uint8Array,
} as const;

export type CardColumns = {
  [K in keyof typeof CARD_COLUMNS]: InstanceType<(typeof CARD_COLUMNS)[K]>;
};

export const CARD_COLUMN_NAMES = Object.keys(CARD_COLUMNS) as (keyof CardColumns)[];

const cardColumnWidth = (name: keyof CardColumns): number => {
  if (name === 'ids' || name === 'noteIds') return ID_BYTES;
  if (name === 'schedule') return SCHEDULE_STRIDE;
  return 1;
};

/** Structured-cloneable packed representation of `CollectionState.cards`. */
export interface PackedCards {
  /** Total number of cards (packed + raw), in sorted `id` order. */
  count: number;
  columns: CardColumns;
  decks: string[];
  layouts: string[];
  /** `[index, card]` for cards that could not be represented losslessly in columns. */
  raw: [index: number, card: Card][];
}

function createCardColumns(count: number): CardColumns {
  return Object.fromEntries(
    CARD_COLUMN_NAMES.map((name) => [name, new CARD_COLUMNS[name](count * cardColumnWidth(name))]),
  ) as unknown as CardColumns;
}

function cloneCard(c: Card): Card {
  return { ...c, schedule: { ...c.schedule } };
}

function isCanonicalSchedule(s: CardScheduleState): boolean {
  if (!s || typeof s !== 'object') return false;
  const expectedKeys =
    8 + (s.last_review !== undefined ? 1 : 0) + (s.version !== undefined ? 1 : 0);
  if (Object.keys(s).length !== expectedKeys) return false;
  if (!isInt(s.state, 0, 3)) return false;
  if (s.last_review !== undefined && typeof s.last_review !== 'number') return false;
  if (s.version !== undefined && !isInt(s.version, 0, 0xffff)) return false;
  return (
    typeof s.due === 'number' &&
    typeof s.stability === 'number' &&
    typeof s.difficulty === 'number' &&
    typeof s.scheduled_days === 'number' &&
    typeof s.learning_steps === 'number' &&
    typeof s.reps === 'number' &&
    typeof s.lapses === 'number'
  );
}

function isCanonicalCard(c: Card): boolean {
  if (!isCanonicalSchedule(c.schedule)) return false;
  if (c.empty !== undefined && c.empty !== true) return false;
  const expectedKeys =
    6 +
    (c.last_reviewed_at !== undefined ? 1 : 0) +
    (c.last_reviewed_tz_offset !== undefined ? 1 : 0) +
    (c.empty !== undefined ? 1 : 0);
  if (Object.keys(c).length !== expectedKeys) return false;
  if (!isInt(c.variant, 0, 0xffff)) return false;
  if (c.last_reviewed_at !== undefined && typeof c.last_reviewed_at !== 'number') return false;
  return (
    c.last_reviewed_tz_offset === undefined || isInt(c.last_reviewed_tz_offset, -0x8000, 0x7fff)
  );
}

function writeCardOptionalFields(c: Card, row: number, columns: CardColumns): void {
  let flags = 0;
  if (c.schedule.last_review !== undefined) {
    flags |= FLAG_LAST_REVIEW;
    columns.lastReview[row] = c.schedule.last_review;
  }
  if (c.last_reviewed_at !== undefined) {
    flags |= FLAG_LAST_AT;
    columns.lastAt[row] = c.last_reviewed_at;
  }
  if (c.last_reviewed_tz_offset !== undefined) {
    flags |= FLAG_LAST_TZ;
    columns.lastTz[row] = c.last_reviewed_tz_offset;
  }
  if (c.empty !== undefined) flags |= FLAG_EMPTY;
  if (c.schedule.version !== undefined) {
    flags |= FLAG_SCHED_VERSION;
    columns.schedVersion[row] = c.schedule.version;
  }
  columns.flags[row] = flags;
}

function tryPackCard(
  c: Card,
  row: number,
  columns: CardColumns,
  decks: StringDict,
  layouts: StringDict,
): boolean {
  if (!isCanonicalCard(c)) return false;
  const idOffset = row * ID_BYTES;
  if (!writeUuid(c.id, columns.ids, idOffset) || !writeUuid(c.note_id, columns.noteIds, idOffset)) {
    return false;
  }
  const deckIdx = decks.indexOf(c.deck_id);
  const layoutIdx = layouts.indexOf(c.layout_id);
  if (deckIdx < 0 || layoutIdx < 0) return false;

  const s = c.schedule;
  columns.deck[row] = deckIdx;
  columns.layout[row] = layoutIdx;
  columns.variant[row] = c.variant;
  const so = row * SCHEDULE_STRIDE;
  columns.schedule[so] = s.due;
  columns.schedule[so + 1] = s.stability;
  columns.schedule[so + 2] = s.difficulty;
  columns.schedule[so + 3] = s.scheduled_days;
  columns.schedule[so + 4] = s.learning_steps;
  columns.schedule[so + 5] = s.reps;
  columns.schedule[so + 6] = s.lapses;
  columns.schedule[so + 7] = s.state;
  writeCardOptionalFields(c, row, columns);
  return true;
}

/** Packs `cards` into fixed-width columns in code-unit sorted `id` order. */
export function packCards(cards: ReadonlyMap<string, Card>): PackedCards {
  const ordered = sortIfNeeded([...cards.values()], (a, b) => compareCodeUnits(a.id, b.id));
  const count = ordered.length;
  const columns = createCardColumns(count);
  const decks = new StringDict([], 1 << 16);
  const layouts = new StringDict([], 1 << 16);
  const raw: PackedCards['raw'] = [];
  for (let i = 0; i < count; i++) {
    const c = ordered[i] as Card;
    if (!tryPackCard(c, i, columns, decks, layouts)) {
      raw.push([i, cloneCard(c)]);
    }
  }
  return {
    count,
    columns,
    decks: decks.values,
    layouts: layouts.values,
    raw,
  };
}

/** Validates structural integrity of `packed` (typed arrays, lengths, dictionary bounds, raw indices). */
export function packedCardsIntact(packed: PackedCards): boolean {
  if (!packed || typeof packed !== 'object') return false;
  const { count, columns, decks, layouts, raw } = packed;
  if (!isInt(count, 0, 0xffffffff) || !columns) return false;
  if (!Array.isArray(decks) || !Array.isArray(layouts) || !Array.isArray(raw)) return false;
  let prevRaw = -1;
  for (const entry of raw) {
    if (
      !Array.isArray(entry) ||
      !isInt(entry[0], prevRaw + 1, count - 1) ||
      typeof entry[1] !== 'object' ||
      entry[1] === null
    ) {
      return false;
    }
    prevRaw = entry[0];
  }
  return (
    CARD_COLUMN_NAMES.every(
      (name) =>
        columns[name] instanceof CARD_COLUMNS[name] &&
        columns[name].length === count * cardColumnWidth(name),
    ) &&
    indexesFit(columns.deck, decks.length, raw.length) &&
    indexesFit(columns.layout, layouts.length, raw.length)
  );
}

function unpackCardRow(
  c: CardColumns,
  decks: readonly string[],
  layouts: readonly string[],
  i: number,
): Card {
  const so = i * SCHEDULE_STRIDE;
  const flags = c.flags[i] ?? 0;
  const schedule: CardScheduleState = {
    due: c.schedule[so] ?? 0,
    stability: c.schedule[so + 1] ?? 0,
    difficulty: c.schedule[so + 2] ?? 0,
    scheduled_days: c.schedule[so + 3] ?? 0,
    learning_steps: c.schedule[so + 4] ?? 0,
    reps: c.schedule[so + 5] ?? 0,
    lapses: c.schedule[so + 6] ?? 0,
    state: (c.schedule[so + 7] ?? 0) as CardLearningState,
  };
  if (flags & FLAG_LAST_REVIEW) schedule.last_review = c.lastReview[i] ?? 0;
  if (flags & FLAG_SCHED_VERSION) schedule.version = c.schedVersion[i] ?? 0;
  const idOffset = i * ID_BYTES;
  const card: Card = {
    id: readUuid(c.ids, idOffset),
    note_id: readUuid(c.noteIds, idOffset),
    deck_id: decks[c.deck[i] ?? 0] ?? '',
    layout_id: layouts[c.layout[i] ?? 0] ?? '',
    variant: c.variant[i] ?? 0,
    schedule,
  };
  if (flags & FLAG_LAST_AT) card.last_reviewed_at = c.lastAt[i] ?? 0;
  if (flags & FLAG_LAST_TZ) card.last_reviewed_tz_offset = c.lastTz[i] ?? 0;
  if (flags & FLAG_EMPTY) card.empty = true;
  return card;
}

/** Unpacks every card in sorted order and calls `visit` for each card (zero intermediate array). */
export function forEachUnpackedCard(
  packed: PackedCards,
  owned: boolean,
  visit: (card: Card) => void,
): void {
  const { count, columns, decks, layouts, raw } = packed;
  let rawPos = 0;
  for (let i = 0; i < count; i++) {
    const rawEntry = raw[rawPos];
    if (rawEntry?.[0] === i) {
      rawPos += 1;
      visit(owned ? rawEntry[1] : cloneCard(rawEntry[1]));
      continue;
    }
    visit(unpackCardRow(columns, decks, layouts, i));
  }
}
