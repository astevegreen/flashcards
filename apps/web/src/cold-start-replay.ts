import { checkLogCoverage } from '@flash/core/check';
import { snapshotIsNewerThanBuild, snapshotNeedsLogReplay } from '@flash/core/snapshot';
import type { FlashEvent } from '@flash/core';
import type { LocalSnapshotRecord } from '@flash/platform';

/** How cold start loads state (see `planColdStart`). */
export interface ColdStartPlan {
  /** The snapshot to hydrate from, or undefined to replay the whole log instead. */
  snapshot: LocalSnapshotRecord | undefined;
  /** The whole log, already read, when there is no snapshot to hydrate. */
  replayedLog: FlashEvent[] | undefined;
  /** Save a snapshot in the current format once the state is built. */
  resave: boolean;
  /**
   * The log lacks history this device held: in a snapshot it can't hydrate (a newer build's), or
   * that its sync cursor says was pulled. It opens on the log alone and saves no snapshot, local
   * or cloud, that would claim that history (CS-02, CS-04).
   */
  historyIncomplete: boolean;
}

const covers = (log: readonly FlashEvent[], watermarks: Readonly<Record<string, number>>) =>
  checkLogCoverage(log, new Map(Object.entries(watermarks))).complete;

/**
 * Decides whether cold start hydrates `snapshot` or replays the log. A current snapshot is
 * hydrated and the log is not read here.
 *
 * A snapshot from a build before media removal lacks the media add registers, one from before
 * #146 can't tell a deck's create settings from its changes, and one from before format 4 can't
 * tell a starter seed's field write from an edit. When the log holds every event such a snapshot
 * covers, the log is replayed instead, so this device agrees with the others. When it doesn't, the
 * snapshot is kept and marked for a resave in the current format, so later launches don't read
 * the whole log again before first paint.
 *
 * A snapshot from a newer build (a rollback) is never hydrated: the log is replayed, and saved
 * over it when it covers the snapshot. When it doesn't, the history only that snapshot holds is
 * kept for the newer build, and this one opens with `historyIncomplete`.
 *
 * With no snapshot (none saved, or one that couldn't be read), `pulled` (the sync cursor's
 * watermarks) says what this device pulled: when the log lacks some of it, the device
 * bootstrapped from a cloud snapshot whose history only its local snapshot held, and it opens with
 * `historyIncomplete`. Without a snapshot or a cursor there is nothing to plan, and the log isn't
 * read here.
 *
 * Loaded behind a dynamic import in `main.tsx`, so it adds nothing to the initial bundle.
 */
export async function planColdStart(
  snapshot: LocalSnapshotRecord | undefined,
  getAllEvents: () => Promise<FlashEvent[]>,
  pulled: Readonly<Record<string, number>> = {},
): Promise<ColdStartPlan> {
  const plan: ColdStartPlan = {
    snapshot,
    replayedLog: undefined,
    resave: false,
    historyIncomplete: false,
  };
  if (snapshot) {
    const newer = snapshotIsNewerThanBuild(snapshot.snapshot);
    if (!newer && !snapshotNeedsLogReplay(snapshot.snapshot)) return plan;
    const all = await getAllEvents();
    const complete = covers(all, snapshot.snapshot.watermarks);
    if (newer || complete) {
      return {
        snapshot: undefined,
        replayedLog: all,
        resave: complete,
        historyIncomplete: !complete,
      };
    }
    return { ...plan, resave: true };
  }
  if (Object.keys(pulled).length === 0) return plan;
  const all = await getAllEvents();
  return { ...plan, replayedLog: all, historyIncomplete: !covers(all, pulled) };
}
