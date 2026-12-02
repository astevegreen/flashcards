import { checkLogCoverage } from '@flash/core/check';
import { snapshotNeedsLogReplay } from '@flash/core/snapshot';
import type { FlashEvent } from '@flash/core';
import type { LocalSnapshotRecord } from '@flash/platform';

/** How cold start loads state from a local snapshot it found (see `planColdStart`). */
export interface ColdStartPlan {
  /** The snapshot to hydrate from, or undefined to replay the whole log instead. */
  snapshot: LocalSnapshotRecord | undefined;
  /** The whole log, already read, when the snapshot is dropped for a replay. */
  replayedLog: FlashEvent[] | undefined;
  /** The snapshot is kept but in an old format: save it again once hydrated. */
  resave: boolean;
}

/**
 * Decides whether cold start hydrates `snapshot` or replays the log. A snapshot from a build
 * before media removal lacks the media add registers, one from before #146 can't tell a deck's
 * create settings from its changes, and one from before format 4 can't tell a starter seed's
 * field write from an edit. When the log holds every event such a snapshot covers,
 * the log is replayed instead, so this device agrees with the others. When it doesn't, the
 * snapshot is kept and marked for a resave in the current format, so later launches don't read
 * the whole log again before first paint. A current snapshot never reads the log here.
 *
 * Loaded behind a dynamic import in `main.tsx`, only when a snapshot exists, so it adds nothing
 * to the initial bundle.
 */
export async function planColdStart(
  snapshot: LocalSnapshotRecord,
  getAllEvents: () => Promise<FlashEvent[]>,
): Promise<ColdStartPlan> {
  if (!snapshotNeedsLogReplay(snapshot.snapshot)) {
    return { snapshot, replayedLog: undefined, resave: false };
  }
  const all = await getAllEvents();
  const watermarks = new Map(Object.entries(snapshot.snapshot.watermarks));
  if (checkLogCoverage(all, watermarks).complete) {
    return { snapshot: undefined, replayedLog: all, resave: true };
  }
  return { snapshot, replayedLog: undefined, resave: true };
}
