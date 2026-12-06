import type { ApplyMutationCollector, CollectionState } from './replay.ts';
import type { FlashEvent, KnownEvent } from './types.ts';

/*
 * The part of `DeckDeleted` replay that the initial study-screen chunk carries (§8): a slot that
 * replay calls. The tombstone, the drop rule and the purge (`deck-purge.ts`, rules in its module
 * doc) load only where a delete can reach a state: snapshot hydration, Worker patches, Check
 * database, the sync runner, the delete action and cold-start replay of a log with a delete each
 * call `installDeckPurge` first.
 *
 * Without it no tombstone or floor can be in a state (each comes from one of those paths), so
 * replay has nothing to drop or purge. A delete that reaches replay on a path that forgot to
 * install it waits in `unknownEvents`, as on a build that predates it, and the next snapshot
 * hydration applies it (`foldDeckDeletedFromUnknown`).
 */

/** What replay calls on `DeckDeleted` and on what it may drop or purge (`deck-purge.ts`). */
export interface DeckDeleteReplay {
  /** True when replay must drop `event` (older than a tombstone or floor); folds a dropped create. */
  drop(state: CollectionState, event: KnownEvent, collector?: ApplyMutationCollector): boolean;
  /** True when replay must drop an event it would keep in `unknownEvents`, for the same reason. */
  dropRetained(state: CollectionState, event: FlashEvent): boolean;
  /** Raises the deck's tombstone; the purge runs once the batch is in. */
  apply(
    state: CollectionState,
    deckId: string,
    hlc: string,
    collector?: ApplyMutationCollector,
  ): void;
  /** Once the batch is in: purges what its deletes and its notes now in a deleted deck left behind. */
  purge(
    state: CollectionState,
    dirtyDecks: Set<string>,
    dirtyNotes: Set<string>,
    collector?: ApplyMutationCollector,
  ): void;
}

/** The installed delete replay, unset while no path that can bring a delete has run. */
export let deckDeleteReplay: DeckDeleteReplay | undefined;

/** Fills the slot (`installDeckPurge` in `deck-purge.ts` calls this). */
export function setDeckDeleteReplay(replay: DeckDeleteReplay): void {
  deckDeleteReplay = replay;
}
