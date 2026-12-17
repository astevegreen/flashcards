/**
 * `CollectionState.fieldHlcs`: a plain `Map` that also counts the deletes and clears it has seen.
 *
 * Caches derived from its keys (the suspended-card candidates in ./suspension.ts, the tag-add
 * index in ./tag-adds.ts) are keyed on
 * `size` plus `deletions`: an added key changes the size, and any delete, even one followed by an
 * add that brings the size back, changes `deletions`, so the cache sees every change of the key
 * set without a counter at each of the many places that write a register. `set` is not
 * overridden, so writing a register costs what it did.
 */
export class RegisterMap extends Map<string, string> {
  /** How many deletes or clears removed at least one key. */
  deletions = 0;

  override delete(key: string): boolean {
    const removed = super.delete(key);
    if (removed) this.deletions += 1;
    return removed;
  }

  override clear(): void {
    if (this.size > 0) this.deletions += 1;
    super.clear();
  }
}

/** `deletions` of a `RegisterMap`; 0 for a plain `Map` (a hand-built state). */
export function registerDeletions(registers: ReadonlyMap<string, string>): number {
  return registers instanceof RegisterMap ? registers.deletions : 0;
}
