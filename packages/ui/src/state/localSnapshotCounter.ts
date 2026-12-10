/**
 * When to save the local snapshot (R10). Local edits (AppProvider) and syncs (syncRunner) share one
 * counter, the event total at the last snapshot either of them saved, so neither saves a snapshot
 * the other just saved, and the events from both together still bring the next one.
 */

/** The fewest events between local snapshots: the whole cadence up to 2,000 cards. */
export const LOCAL_SNAPSHOT_EVERY_EVENTS = 200;

/**
 * The most events between local snapshots, reached at 20,000 cards. It bounds what a boot replays
 * after the snapshot: 2,000 reviews are ~60 ms on a desktop (`pnpm bench`, P5 delta rows).
 */
export const LOCAL_SNAPSHOT_MAX_EVERY_EVENTS = 2000;

/** Cards per event of cadence: one more event between snapshots for every 10 cards. */
const CARDS_PER_EVENT = 10;

/**
 * Events between local snapshots for a collection of `cardCount` cards: `cardCount / 10`, at least
 * 200 and at most 2,000. A snapshot's serialize and IndexedDB clone grow with the collection and
 * stall the rating that takes it (perf plan item 5), so a bigger collection takes them less often;
 * the stall per rating stays about the same. A stopgap until the packed snapshot (item 1b).
 */
export function localSnapshotEveryEvents(cardCount: number): number {
  const scaled = Math.ceil(Math.max(0, cardCount) / CARDS_PER_EVENT);
  return Math.min(LOCAL_SNAPSHOT_MAX_EVERY_EVENTS, Math.max(LOCAL_SNAPSHOT_EVERY_EVENTS, scaled));
}

/** The fewest pulled events that make a sync snapshot even when the counter isn't due. */
export const SYNC_PULL_SNAPSHOT_EVENTS = 100;

/**
 * A sync that pulls this many events snapshots even when the counter isn't due (syncRunner): half
 * the local cadence for `cardCount` cards, at least 100. A pull that leaves the counter not due
 * already keeps the next boot's replay under one cadence, so the early snapshot only shortens it;
 * at a fixed 100 it cost a 20k-card collection a ~600 ms snapshot for every 100 pulled events,
 * ten times as often per event as its local edits pay. Up to 2,000 cards this stays 100.
 */
export function syncPullSnapshotEvents(cardCount: number): number {
  return Math.max(SYNC_PULL_SNAPSHOT_EVENTS, Math.ceil(localSnapshotEveryEvents(cardCount) / 2));
}

export function localSnapshotDue(
  counter: { current: number },
  totalNow: number,
  cardCount: number,
): boolean {
  return totalNow - counter.current >= localSnapshotEveryEvents(cardCount);
}

/**
 * Moves the counter to `totalNow` when a snapshot is decided, before its queued write runs, so an
 * edit queued meanwhile doesn't take a second snapshot of the same events. The returned function
 * gives the claim back when that write then fails: unless another snapshot has moved the counter
 * since, the next edit is due again instead of a whole cadence late.
 */
export function claimLocalSnapshot(counter: { current: number }, totalNow: number): () => void {
  const previous = counter.current;
  counter.current = totalNow;
  return () => {
    if (counter.current === totalNow) counter.current = previous;
  };
}
