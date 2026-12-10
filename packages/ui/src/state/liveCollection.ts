import { createEventFactory, getTotalAppliedEventCount } from '@flash/core';
import type { CollectionState, EventFactory, SyncCursorState } from '@flash/core';
import type { DeviceMeta } from '@flash/platform';
import { buildWatermarks, createSyncShell, type SyncShell } from './syncShell.ts';

/**
 * AppProvider's live collection, held outside React. Appends mutate `stateRef.current` in place
 * and replace `metaRef.current`; event handlers, effects and the lazy sync runtime read these
 * boxes after a render. A render never reads them: it reads AppProvider's React state
 * (`collectionState`, `stateVersion`, `meta`), which every change here also updates.
 */
export interface LiveCollection {
  readonly stateRef: { current: CollectionState };
  readonly metaRef: { current: DeviceMeta };
  readonly factoryRef: { current: EventFactory };
  /**
   * Events applied when the last local snapshot was taken, by a local edit or by a sync (one
   * counter for both, so neither writes a snapshot the other just wrote).
   */
  readonly lastLocalSnapshotCountRef: { current: number };
  /** Queues for the sync controller until it loads after first paint (P1). */
  readonly syncShell: SyncShell;
}

/**
 * Events in the last local snapshot at boot. A boot from a snapshot replays the events after it and
 * doesn't save again, so the counter starts at the snapshot's own total: those events count towards
 * the next snapshot, and sessions shorter than the cadence can't pile them up from boot to boot. A
 * boot without one replayed the whole log and saved it (apps/web main.tsx), or the log is shorter
 * than any cadence. (A snapshot boot that re-saves an upgraded snapshot may take one extra snapshot
 * on its first edits; that is rare and harmless.)
 */
function bootSnapshotCount(state: CollectionState): number {
  return state.snapshotEventCount > 0 ? state.snapshotEventCount : getTotalAppliedEventCount(state);
}

/** Built once per AppProvider mount (its `useState` initializer). */
export function createLiveCollection(
  state: CollectionState,
  meta: DeviceMeta,
  cursor: SyncCursorState | undefined,
): LiveCollection {
  const metaRef = { current: meta };
  return {
    stateRef: { current: state },
    metaRef,
    factoryRef: { current: createEventFactory(meta.deviceId, meta.seq, meta.hlc) },
    lastLocalSnapshotCountRef: { current: bootSnapshotCount(state) },
    syncShell: createSyncShell(() =>
      buildWatermarks(metaRef.current.deviceId, metaRef.current.seq, cursor),
    ),
  };
}
