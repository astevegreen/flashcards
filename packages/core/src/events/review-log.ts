import type { ReviewRecord } from '../model/types.ts';

/**
 * Review lists still packed as a local snapshot stored them (`PackedReviewRows` in
 * `review-pack.ts`, which only the lazily loaded snapshot code imports). A row is a card.
 */
export interface PackedReviewSource {
  /** The card of each row, in the order the log lists them. */
  readonly cardIds: readonly string[];
  /** A new copy of the row's records. */
  read(row: number): ReviewRecord[];
  /** How many reviews the row holds. */
  countAt(row: number): number;
  /** The row's newest `reviewed_at`, 0 when it has none. */
  latestAt(row: number): number;
  /** Calls `visit` with the `reviewed_at` and `tz_offset` of each review of the row. */
  eachTime(row: number, visit: ReviewTimeVisitor): void;
}

export type ReviewTimeVisitor = (reviewedAt: number, tzOffset: number) => void;

/** `CollectionState.reviewIdToCardId`: the card each review belongs to. */
export interface ReviewCardIndex {
  get(reviewId: string): string | undefined;
  has(reviewId: string): boolean;
  set(reviewId: string, cardId: string): unknown;
}

/**
 * Every card's review history, keyed by card id: `CollectionState.reviewsByCard`.
 *
 * It has the `Map` surface its callers use. A log hydrated from a packed local snapshot (perf plan
 * item 1b) holds each card's row number until something asks for that card's list, and decodes
 * and keeps the list then, so boot builds no review records. `copyOf`, `peek`, `hasAtLeast`,
 * `cardsReviewedSince`, `latestReviewMs` and `eachTime` answer without keeping a decoded list;
 * `values` and `entries` decode every card they reach. Kept lean: it is in the initial
 * study-screen chunk.
 */
export class ReviewLog implements Iterable<[string, ReviewRecord[]]> {
  /** A card's live list, or its row in `packed` while nothing has asked for it. */
  private readonly lists = new Map<string, ReviewRecord[] | number>();
  /** The snapshot rows the numbers in `lists` point into. */
  readonly packed: PackedReviewSource | undefined;

  constructor(packed?: PackedReviewSource) {
    this.packed = packed;
    packed?.cardIds.forEach((cardId, row) => this.lists.set(cardId, row));
  }

  get size(): number {
    return this.lists.size;
  }

  /** The card's live list: a caller may push to it, then `set` it back. */
  get(cardId: string): ReviewRecord[] | undefined {
    const held = this.lists.get(cardId);
    if (typeof held !== 'number') return held;
    const list = this.packed?.read(held) ?? [];
    this.lists.set(cardId, list);
    return list;
  }

  has(cardId: string): boolean {
    return this.lists.has(cardId);
  }

  set(cardId: string, list: ReviewRecord[]): this {
    this.lists.set(cardId, list);
    return this;
  }

  delete(cardId: string): boolean {
    return this.lists.delete(cardId);
  }

  keys(): MapIterator<string> {
    return this.lists.keys();
  }

  *values(): Generator<ReviewRecord[], undefined> {
    for (const [, list] of this) yield list;
  }

  entries(): Generator<[string, ReviewRecord[]], undefined> {
    return this[Symbol.iterator]();
  }

  *[Symbol.iterator](): Generator<[string, ReviewRecord[]], undefined> {
    for (const cardId of this.lists.keys()) yield [cardId, this.get(cardId) ?? []];
  }

  /** The card's row in `packed` while its list is still packed, else its live list. */
  held(cardId: string): ReviewRecord[] | number | undefined {
    return this.lists.get(cardId);
  }

  /** Whether the log holds `count` reviews or more. */
  hasAtLeast(count: number): boolean {
    let left = count;
    for (const held of this.lists.values()) {
      if (left <= 0) break;
      left -= typeof held === 'number' ? (this.packed?.countAt(held) ?? 0) : held.length;
    }
    return left <= 0;
  }

  /** The cards last reviewed at `sinceMs` or later, in log order. */
  *cardsReviewedSince(sinceMs: number): Generator<string> {
    for (const [cardId, held] of this.lists) if (this.latestOf(held) >= sinceMs) yield cardId;
  }

  /** The newest `reviewed_at` of all reviews, 0 with none: O(all reviews). */
  latestReviewMs(): number {
    let latest = 0;
    for (const held of this.lists.values()) latest = Math.max(latest, this.latestOf(held));
    return latest;
  }

  private latestOf(held: ReviewRecord[] | number): number {
    if (typeof held === 'number') return this.packed?.latestAt(held) ?? 0;
    let latest = 0;
    for (const r of held) if (r.reviewed_at > latest) latest = r.reviewed_at;
    return latest;
  }

  /** Calls `visit` with the time and time zone of each of the card's reviews, undone ones too. */
  eachTime(cardId: string, visit: ReviewTimeVisitor): void {
    const held = this.lists.get(cardId);
    if (typeof held === 'number') this.packed?.eachTime(held, visit);
    else held?.forEach((r) => visit(r.reviewed_at, r.tz_offset));
  }

  /** A copy of the card's list (each record shallow-copied), or `undefined` when it has none. */
  copyOf(cardId: string): ReviewRecord[] | undefined {
    const held = this.lists.get(cardId);
    if (typeof held === 'number') return this.packed?.read(held);
    return held?.map((r) => ({ ...r }));
  }

  /**
   * The card's own list, not a copy, for a caller that reads it at once and neither changes nor
   * keeps it (`SerializeOptions.shallow`, P6).
   */
  peek(cardId: string): ReviewRecord[] | undefined {
    const held = this.lists.get(cardId);
    if (typeof held === 'number') return this.packed?.read(held);
    return held;
  }

  /** Stores a copy of `list` (each record shallow-copied) for the card and returns that copy. */
  setCopy(cardId: string, list: readonly ReviewRecord[]): ReviewRecord[] {
    const copy = list.map((r) => ({ ...r }));
    this.lists.set(cardId, copy);
    return copy;
  }
}
