import { checkLogCoverage } from '@flash/core/check';
import {
  isFullyPackedSnapshot,
  isPackedSnapshot,
  packedCardsIntact,
  packedFieldHlcsIntact,
  packedReviewsIntact,
  snapshotIsNewerThanBuild,
  snapshotNeedsLogReplay,
  type LocalCollectionState,
} from '@flash/core/snapshot';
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

function isWhole(state: LocalCollectionState): boolean {
  if (!isPackedSnapshot(state)) return true;
  if (!packedReviewsIntact(state.packedReviews)) return false;
  if ('packedCards' in state || 'packedFieldHlcs' in state) {
    return (
      isFullyPackedSnapshot(state) &&
      packedCardsIntact(state.packedCards) &&
      packedFieldHlcsIntact(state.packedFieldHlcs)
    );
  }
  return (
    Array.isArray(state.cards) && Boolean(state.fieldHlcs) && typeof state.fieldHlcs === 'object'
  );
}

/**
 * Whether `log` holds every event of `pulled` that a snapshot at `watermarks` doesn't. Counts each
 * device's distinct seqs, as `checkLogCoverage` does, so an event stored twice hides no gap.
 */
function reaches(
  log: readonly FlashEvent[],
  watermarks: Readonly<Record<string, number>>,
  pulled: Readonly<Record<string, number>>,
): boolean {
  const past = new Map(Object.keys(pulled).map((device) => [device, new Set<number>()]));
  for (const e of log) {
    if (e.seq > (watermarks[e.device] ?? 0) && e.seq <= (pulled[e.device] ?? 0)) {
      past.get(e.device)?.add(e.seq);
    }
  }
  return Object.entries(pulled).every(
    ([device, seq]) => (past.get(device)?.size ?? 0) >= seq - (watermarks[device] ?? 0),
  );
}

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
 * A plain (format 6) snapshot from the build before is hydrated and saved again packed, so the
 * next launch is the fast one. One handed over because a newer one couldn't be read
 * (`newerUnreadable`) may lack history only that one held: when it and the log together don't
 * reach what the sync cursor pulled, it is still the most this device has, so it is hydrated, with
 * `historyIncomplete`.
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
  stored: LocalSnapshotRecord | undefined,
  getAllEvents: () => Promise<FlashEvent[]>,
  pulled: Readonly<Record<string, number>> = {},
): Promise<ColdStartPlan> {
  // Packed reviews that lost a part are as good as no snapshot.
  const snapshot = stored && isWhole(stored.snapshot) ? stored : undefined;
  const plan: ColdStartPlan = {
    snapshot,
    replayedLog: undefined,
    resave: false,
    historyIncomplete: false,
  };
  if (snapshot) {
    const newer = snapshotIsNewerThanBuild(snapshot.snapshot);
    const resave = !isFullyPackedSnapshot(snapshot.snapshot);
    const current = !newer && !snapshotNeedsLogReplay(snapshot.snapshot);
    if (current && !snapshot.newerUnreadable) return { ...plan, resave };
    const all = await getAllEvents();
    if (snapshot.newerUnreadable && !reaches(all, snapshot.snapshot.watermarks, pulled)) {
      // Older than this build's format, so never `newer`.
      return { ...plan, historyIncomplete: true };
    }
    if (current) return { ...plan, resave };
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
