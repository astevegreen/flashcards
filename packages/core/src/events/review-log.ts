import type { ReviewRecord } from '../model/types.ts';

/**
 * Every card's review history, keyed by card id: `CollectionState.reviewsByCard`.
 *
 * It has the `Map` surface the existing callers use, backed today by a plain in-memory `Map`. It is
 * a class so a packed backing (perf plan item 1b) can later decode one card's list on demand
 * without touching the callers. `copyOf` and `setCopy` are the copy-in / copy-out points for
 * snapshots and replay-worker patches. Kept lean: it is in the initial study-screen chunk.
 */
export class ReviewLog implements Iterable<[string, ReviewRecord[]]> {
  private readonly lists = new Map<string, ReviewRecord[]>();

  get size(): number {
    return this.lists.size;
  }

  /** The card's live list: a caller may push to it, then `set` it back. */
  get(cardId: string): ReviewRecord[] | undefined {
    return this.lists.get(cardId);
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

  values(): MapIterator<ReviewRecord[]> {
    return this.lists.values();
  }

  entries(): MapIterator<[string, ReviewRecord[]]> {
    return this.lists.entries();
  }

  [Symbol.iterator](): MapIterator<[string, ReviewRecord[]]> {
    return this.lists.entries();
  }

  /** A copy of the card's list (each record shallow-copied), or `undefined` when it has none. */
  copyOf(cardId: string): ReviewRecord[] | undefined {
    return this.lists.get(cardId)?.map((r) => ({ ...r }));
  }

  /** Stores a copy of `list` (each record shallow-copied) for the card and returns that copy. */
  setCopy(cardId: string, list: readonly ReviewRecord[]): ReviewRecord[] {
    const copy = list.map((r) => ({ ...r }));
    this.lists.set(cardId, copy);
    return copy;
  }
}
