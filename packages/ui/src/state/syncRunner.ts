import {
  applyEventsWithDiff,
  compareHlc,
  deserializeCollectionState,
  formatHlc,
  getTotalAppliedEventCount,
  isSyncTransportError,
  mergeStatePatch,
  receiveHlc,
  serializeCollectionState,
  serializeLocalSnapshot,
  SyncTransportError,
  type CollectionState,
  type CollectionStatePatch,
  type EventFactory,
  type FlashEvent,
  type LocalCollectionState,
  type SerializedCollectionState,
  type SyncCursorState,
} from '@flash/core';
import { createInitialSyncCursor, runSync } from '@flash/core/sync';
import { describeSyncError } from '../sync/describeSyncError.ts';
import type {
  DeviceMeta,
  PlatformServices,
  ReplayWorkerClient,
  SyncConfig,
  SyncProviderKind,
  SyncTransport,
} from '@flash/platform';
import type { RefObject } from 'react';
import type { SyncUiState, SyncUiStatus } from './useSyncController.ts';
import {
  claimLocalSnapshot,
  localSnapshotDue,
  syncPullSnapshotEvents,
} from './localSnapshotCounter.ts';
import { snapshotWriteAllowed } from './rebuildSignal.ts';
import { MAIN_THREAD_PULL_MAX_EVENTS } from './syncPullThreshold.ts';
import { isNavigatorOnline } from './syncShell.ts';

type SyncSnapshotBuilder = NonNullable<Parameters<typeof runSync>[0]['buildSnapshotState']>;

function buildWatermarks(
  deviceId: string,
  ownSeq: number,
  cursor?: SyncCursorState,
): Record<string, number> {
  const wm: Record<string, number> = { ...(cursor?.remoteWatermarks ?? {}) };
  if (ownSeq > 0) {
    wm[deviceId] = Math.max(wm[deviceId] ?? 0, ownSeq);
  }
  return wm;
}

/**
 * The newest HLC a hydrated state holds: its LWW registers and its reviews (CS-05). Pulled events
 * report their own newest HLC, but the events a snapshot compacted don't, and a later local edit
 * must stamp past them or it loses LWW to a register it never saw.
 */
export function maxStateHlc(state: CollectionState): string | undefined {
  let max: string | undefined;
  for (const hlc of state.fieldHlcs.values()) {
    if (max === undefined || compareHlc(hlc, max) > 0) max = hlc;
  }
  for (const reviews of state.reviewsByCard.values()) {
    for (const review of reviews) {
      if (max === undefined || compareHlc(review.hlc, max) > 0) max = review.hlc;
    }
  }
  return max;
}

/**
 * Runs off-main-thread Web Worker replay while guaranteeing that any local events
 * emitted on the main thread during `worker.hydrate(...)` or `worker.apply(...)`
 * are caught up on the Worker before patches are synchronously merged into `state`.
 */
export async function applyEventsViaWorkerWithConcurrentCatchup(options: {
  worker: ReplayWorkerClient;
  state: CollectionState;
  remoteEvents: readonly FlashEvent[];
  hydrateSnapshot?: () => LocalCollectionState;
  onHydrated?: () => void;
  drainPendingLocalEvents: () => FlashEvent[];
}): Promise<{ changedCardIds: string[]; removedCardIds: string[] }> {
  if (options.hydrateSnapshot) {
    const snapshot = options.hydrateSnapshot();
    await options.worker.hydrate(snapshot);
    options.onHydrated?.();
  }

  const preLocal = options.drainPendingLocalEvents();
  const initialBatch =
    preLocal.length > 0 ? [...preLocal, ...options.remoteEvents] : options.remoteEvents;

  const patches: CollectionStatePatch[] = [];
  patches.push(await options.worker.apply(initialBatch));

  let concurrent = options.drainPendingLocalEvents();
  while (concurrent.length > 0) {
    patches.push(await options.worker.apply(concurrent));
    concurrent = options.drainPendingLocalEvents();
  }

  // Synchronously merge all accumulated patches (zero await window for interleaving)
  const changedSet = new Set<string>();
  const removedSet = new Set<string>();
  for (const patch of patches) {
    const diff = mergeStatePatch(options.state, patch);
    for (const id of diff.removedCardIds) {
      removedSet.add(id);
      changedSet.delete(id);
    }
    for (const id of diff.changedCardIds) {
      changedSet.add(id);
      removedSet.delete(id);
    }
  }

  return {
    changedCardIds: [...changedSet],
    removedCardIds: [...removedSet],
  };
}

export interface SyncRunnerContext {
  platform: PlatformServices;
  stateRef: RefObject<CollectionState>;
  metaRef: RefObject<DeviceMeta>;
  factoryRef: RefObject<EventFactory>;
  configRef: RefObject<SyncConfig>;
  cursorRef: RefObject<SyncCursorState | undefined>;
  localFolderTransportRef: RefObject<SyncTransport | null>;
  workerRef: RefObject<ReplayWorkerClient | null>;
  workerHydratedRef: RefObject<boolean>;
  workerTrackingLocalRef: RefObject<boolean>;
  pendingWorkerLocalEventsRef: RefObject<FlashEvent[]>;
  reviewsSinceSyncRef: RefObject<number>;
  lastLocalSnapshotCountRef: RefObject<number>;
  lastSyncCompletedAtRef: RefObject<number>;
  /**
   * Bumped each time the user answers the "different collection" question. A sync that started
   * before the answer never raises the question again (see runSyncCycle).
   */
  collectionChoiceEpochRef: RefObject<number>;
  /** Bumped on disconnect/reset so an in-flight pre-disconnect sync cannot overwrite post-disconnect state. */
  syncEpochRef?: RefObject<number>;
  enqueuePersist: (task: () => Promise<void>) => Promise<void>;
  /** When this tab started: a collection rebuilt since then keeps its snapshot (rebuildSignal.ts). */
  startedAtMs?: number;
  /** Boot found the log without part of this device's history: no snapshot is written. */
  historyIncomplete?: boolean;
  onStateMutated: (nextMeta?: DeviceMeta) => void;
  onReplaceState: (nextState: CollectionState, nextMeta: DeviceMeta) => void;
  setSyncState: React.Dispatch<React.SetStateAction<SyncUiState>>;
}

async function ensureReplayWorker(ctx: SyncRunnerContext): Promise<ReplayWorkerClient | null> {
  if (ctx.workerRef.current) return ctx.workerRef.current;
  if (!ctx.platform.createReplayWorker) return null;
  const worker = await ctx.platform.createReplayWorker();
  if (worker) {
    ctx.workerRef.current = worker;
    ctx.workerHydratedRef.current = false;
    ctx.workerTrackingLocalRef.current = false;
  }
  return worker;
}

export { MAIN_THREAD_PULL_MAX_EVENTS };

/** Applies pulled events to `ctx.stateRef.current`, in the replay worker when that pays. */
export async function applyRemoteEventsOffMainThread(
  ctx: SyncRunnerContext,
  events: readonly FlashEvent[],
  preSyncCursor?: SyncCursorState,
): Promise<{ changedCardIds: string[]; removedCardIds: string[] }> {
  if (events.length === 0) {
    return { changedCardIds: [], removedCardIds: [] };
  }

  // A hydrated worker must see every event, so it keeps applying them; an un-hydrated one isn't
  // worth hydrating for a small pull (no local events are queued for it while un-hydrated).
  if (!ctx.workerHydratedRef.current && events.length < MAIN_THREAD_PULL_MAX_EVENTS) {
    const diff = applyEventsWithDiff(ctx.stateRef.current, events);
    return { changedCardIds: diff.changedCardIds, removedCardIds: diff.removedCardIds };
  }

  const worker = await ensureReplayWorker(ctx);
  if (worker) {
    try {
      const needsHydrate = !ctx.workerHydratedRef.current;
      return await applyEventsViaWorkerWithConcurrentCatchup({
        worker,
        state: ctx.stateRef.current,
        remoteEvents: events,
        ...(needsHydrate
          ? {
              hydrateSnapshot: () => {
                const snapshot = serializeLocalSnapshot(
                  ctx.stateRef.current,
                  buildWatermarks(
                    ctx.metaRef.current.deviceId,
                    ctx.metaRef.current.seq,
                    preSyncCursor,
                  ),
                );
                ctx.pendingWorkerLocalEventsRef.current = [];
                ctx.workerTrackingLocalRef.current = true;
                return snapshot;
              },
              onHydrated: () => {
                ctx.workerHydratedRef.current = true;
              },
            }
          : {}),
        drainPendingLocalEvents: () => {
          const drained = ctx.pendingWorkerLocalEventsRef.current;
          ctx.pendingWorkerLocalEventsRef.current = [];
          return drained;
        },
      });
    } catch (err) {
      console.warn('Replay worker failed; falling back to main-thread replay:', err);
      worker.terminate();
      ctx.workerRef.current = null;
      ctx.workerHydratedRef.current = false;
      ctx.workerTrackingLocalRef.current = false;
      ctx.pendingWorkerLocalEventsRef.current = [];
    }
  }

  const diff = applyEventsWithDiff(ctx.stateRef.current, events);
  return { changedCardIds: diff.changedCardIds, removedCardIds: diff.removedCardIds };
}

/**
 * The state a sync uploads as its cloud snapshot: `hydratedState` (a remote snapshot this sync
 * hydrated) or else the live state, with `pulledEvents` applied. With neither, the live state is
 * the snapshot as it stands, so it is serialized once: a deserialize and second serialize of it
 * give the same object (a replayed or hydrated state hydrates back to itself), at ~5x the cost.
 */
export function buildCloudSnapshotState(
  live: CollectionState,
  watermarks: Record<string, number>,
  pulledEvents: readonly FlashEvent[],
  hydratedState?: SerializedCollectionState,
): { state: SerializedCollectionState; totalEvents: number; watermarks: Record<string, number> } {
  if (!hydratedState && pulledEvents.length === 0) {
    return {
      state: serializeCollectionState(live, watermarks),
      totalEvents: getTotalAppliedEventCount(live),
      watermarks,
    };
  }
  const snapState = deserializeCollectionState(
    hydratedState ?? serializeCollectionState(live, watermarks),
  );
  if (pulledEvents.length > 0) {
    applyEventsWithDiff(snapState, pulledEvents);
  }
  return {
    state: serializeCollectionState(snapState, watermarks),
    totalEvents: getTotalAppliedEventCount(snapState),
    watermarks,
  };
}

async function restoreLocalFolderTransport(ctx: SyncRunnerContext): Promise<SyncTransport | null> {
  if (ctx.localFolderTransportRef.current) {
    return ctx.localFolderTransportRef.current;
  }
  const restored = await ctx.platform.restoreLocalSyncFolder({ requestPermission: false });
  if (!restored) return null;
  ctx.localFolderTransportRef.current = restored.transport;
  return restored.transport;
}

async function resolveActiveTransport(
  ctx: SyncRunnerContext,
  provider: SyncProviderKind,
): Promise<SyncTransport | null> {
  const platform = ctx.platform;
  switch (provider) {
    case 'dev_channel':
      return platform.syncTransport;
    case 'google_drive':
      return platform.createGoogleDriveTransport();
    case 'dropbox':
      return (await platform.createDropboxTransport?.()) ?? null;
    case 'onedrive':
      return (await platform.createOneDriveTransport?.()) ?? null;
    case 'icloud':
      return (await platform.createICloudTransport?.()) ?? null;
    case 'local_folder':
      return restoreLocalFolderTransport(ctx);
    default:
      return null;
  }
}

export const SYNC_CYCLE_TIMEOUT_MS = 90_000;

function detectDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Web';
}

export async function runSyncCycle(
  ctx: SyncRunnerContext,
  provider: SyncProviderKind,
  opts?: { syncEpoch?: number; cycleTimeoutMs?: number },
): Promise<void> {
  const isStale = () =>
    opts?.syncEpoch !== undefined &&
    ctx.syncEpochRef !== undefined &&
    ctx.syncEpochRef.current !== opts.syncEpoch;
  const choiceEpoch = ctx.collectionChoiceEpochRef.current;
  try {
    await ctx.enqueuePersist(async () => {});
    if (isStale()) return;
    // A Check database rebuild replaced the collection on disk since this tab started: the tab is
    // stale until it reloads (its reload prompt shows), so it stops syncing.
    if (!(await snapshotWriteAllowed(ctx.platform.storage, ctx.startedAtMs))) {
      if (!isStale()) ctx.setSyncState((prev) => ({ ...prev, status: 'idle' }));
      return;
    }

    const transport = await resolveActiveTransport(ctx, provider);
    if (isStale()) return;
    if (!transport) {
      ctx.setSyncState((prev) => ({
        ...prev,
        status: provider === 'local_folder' ? 'reconnect_required' : 'disconnected',
        errorMessage:
          provider === 'local_folder'
            ? 'Select or reconnect your local sync folder in Settings.'
            : "Couldn't connect to your sync service. Check your settings and try again.",
      }));
      return;
    }

    const currentCursor =
      ctx.cursorRef.current ??
      (await ctx.platform.storage.getSyncCursor()) ??
      createInitialSyncCursor(ctx.metaRef.current.collectionId);
    if (isStale()) return;
    ctx.cursorRef.current = currentCursor;

    const deviceId = ctx.metaRef.current.deviceId;
    const localOwnSeq = ctx.metaRef.current.seq;
    const canBootstrap = ctx.stateRef.current.decks.size === 0 && localOwnSeq === 0;

    // An add-device link names the collection this device should join. Fresh devices only.
    let expectedCollectionId: string | undefined;
    if (
      currentCursor.collectionId === undefined &&
      ctx.metaRef.current.collectionId === undefined
    ) {
      const { addDeviceExpectationResource } = await import('../sync/addDeviceExpectation.ts');
      const expected = await addDeviceExpectationResource(ctx.platform.storage);
      if (expected?.provider === provider) expectedCollectionId = expected.collectionId;
    }

    const buildSnapshotState: SyncSnapshotBuilder = (pulledEvents, hydratedSnap) =>
      Promise.resolve(
        buildCloudSnapshotState(
          ctx.stateRef.current,
          buildWatermarks(deviceId, localOwnSeq, currentCursor),
          pulledEvents,
          hydratedSnap?.state,
        ),
      );
    const cycleTimeoutMs = opts?.cycleTimeoutMs ?? SYNC_CYCLE_TIMEOUT_MS;
    const syncPromise = runSync({
      transport,
      ...(expectedCollectionId !== undefined ? { expectedCollectionId } : {}),
      deviceId,
      deviceName: detectDeviceLabel(),
      cursor: currentCursor,
      localOwnSeq,
      currentTotalEvents: getTotalAppliedEventCount(ctx.stateRef.current),
      canBootstrapFromSnapshot: canBootstrap,
      // Phones and tablets cap snapshot size below the engine default (see `syncSnapshotLimits`).
      ...(ctx.platform.syncSnapshotLimits
        ? { snapshotLimits: ctx.platform.syncSnapshotLimits }
        : {}),
      getLocalEventsAfterSeq: (afterSeq) =>
        ctx.platform.storage.getDeviceEventsAfterSeq(deviceId, afterSeq),
      mediaStore: {
        getLocalMedia: (hash) => ctx.platform.storage.getMedia(hash),
        putLocalMedia: (media) => ctx.platform.storage.putMedia(media),
      },
      knownMediaEntries: [...ctx.stateRef.current.media.values()],
      // Events still sync both ways, but a device that booted without part of its history writes
      // no cloud snapshot: its watermarks would tell new devices they hold that history.
      ...(ctx.historyIncomplete ? {} : { buildSnapshotState }),
    });

    let cycleTimer: ReturnType<typeof setTimeout> | undefined;
    const result =
      cycleTimeoutMs > 0
        ? await Promise.race([
            syncPromise,
            new Promise<never>((_resolve, reject) => {
              cycleTimer = setTimeout(() => {
                reject(
                  new SyncTransportError(
                    'NETWORK',
                    'Sync timed out. Check your connection and try again.',
                  ),
                );
              }, cycleTimeoutMs);
            }),
          ]).finally(() => {
            if (cycleTimer !== undefined) clearTimeout(cycleTimer);
          })
        : await syncPromise;

    if (isStale()) return;

    if (result.status === 'collection_choice_required') {
      // Nothing was bound, pulled or pushed: wait for the user's choice (see resolveCollectionChoice).
      // The user answered while this sync was running (it read the old add-device link): the
      // answer stands, and this stale result must not ask again.
      if (ctx.collectionChoiceEpochRef.current !== choiceEpoch) return;
      ctx.setSyncState(({ errorMessage: _stale, ...prev }) => ({
        ...prev,
        status: 'idle',
        readOnly: true,
        errorMessage:
          'This account holds a different collection from the device that showed the code. Choose below which one to use; nothing has been changed yet.',
        pendingCount: Math.max(0, ctx.metaRef.current.seq - currentCursor.lastPushedSeq),
        collectionChoice: {
          expectedCollectionId: expectedCollectionId ?? '',
          remoteCollectionId: result.collectionId ?? '',
        },
      }));
      return;
    }

    ctx.cursorRef.current = result.cursor;
    ctx.reviewsSinceSyncRef.current = 0;
    ctx.lastSyncCompletedAtRef.current = result.cursor.lastSyncedAt ?? Date.now();

    if (result.status === 'collection_mismatch') {
      ctx.setSyncState((prev) => ({
        ...prev,
        status: 'error',
        readOnly: true,
        errorMessage:
          result.message ??
          'This account already holds a different collection. Disconnect first if you want to switch.',
      }));
      return;
    }

    let nextMeta: DeviceMeta = ctx.metaRef.current;
    let metaChanged = false;
    if (result.collectionId && nextMeta.collectionId !== result.collectionId) {
      nextMeta = { ...nextMeta, collectionId: result.collectionId };
      metaChanged = true;
    }
    const remoteOwnSeq = Math.max(
      result.cursor.lastPushedSeq,
      result.cursor.remoteWatermarks[deviceId] ?? 0,
    );
    if (remoteOwnSeq > nextMeta.seq) {
      nextMeta = { ...nextMeta, seq: remoteOwnSeq };
      ctx.factoryRef.current.setSeq(remoteOwnSeq);
      metaChanged = true;
    }
    if (result.maxRemoteHlc) {
      const mergedHlc = receiveHlc(nextMeta.hlc, result.maxRemoteHlc, Date.now());
      nextMeta = { ...nextMeta, hlc: mergedHlc };
      ctx.factoryRef.current.setHlc(mergedHlc);
      metaChanged = true;
    }

    if (result.hydratedSnapshot) {
      const hydrated = deserializeCollectionState(result.hydratedSnapshot.state);
      if (result.pulledEvents.length > 0) {
        applyEventsWithDiff(hydrated, result.pulledEvents);
      }
      // The clock moves past every HLC the snapshot holds, not only the pulled events' (CS-05).
      const hydratedHlc = maxStateHlc(hydrated);
      if (hydratedHlc) {
        try {
          nextMeta = { ...nextMeta, hlc: receiveHlc(nextMeta.hlc, hydratedHlc, Date.now()) };
          ctx.factoryRef.current.setHlc(nextMeta.hlc);
        } catch {
          // A malformed register HLC can't be merged; the pulled events' merge above still holds.
        }
      }
      if (ctx.metaRef.current.seq > localOwnSeq) {
        // Local events made since the sync started are replayed over the snapshot. Each read
        // awaits, and a rating made during it is persisted after it, so read again until no new
        // local event appeared; the last check and `onReplaceState` run with no await between (D20).
        let caughtUpSeq = localOwnSeq;
        while (ctx.metaRef.current.seq > caughtUpSeq) {
          const targetSeq = ctx.metaRef.current.seq;
          await ctx.enqueuePersist(async () => {});
          const concurrentLocal = await ctx.platform.storage.getDeviceEventsAfterSeq(
            deviceId,
            caughtUpSeq,
          );
          if (concurrentLocal.length > 0) {
            applyEventsWithDiff(hydrated, concurrentLocal);
          }
          // Events up to `targetSeq` were queued before the barrier, so they are on disk now (a
          // failed write is the persist queue's to report); later ones go round again.
          caughtUpSeq = concurrentLocal.reduce((max, e) => Math.max(max, e.seq), targetSeq);
        }
        nextMeta = {
          ...nextMeta,
          seq: Math.max(nextMeta.seq, ctx.metaRef.current.seq),
          hlc: receiveHlc(nextMeta.hlc, formatHlc(ctx.metaRef.current.hlc), Date.now()),
        };
        ctx.factoryRef.current.setSeq(nextMeta.seq);
        ctx.factoryRef.current.setHlc(nextMeta.hlc);
      }
      ctx.workerHydratedRef.current = false;
      ctx.workerTrackingLocalRef.current = false;
      ctx.pendingWorkerLocalEventsRef.current = [];
      ctx.onReplaceState(hydrated, nextMeta);

      const snapWatermarks = buildWatermarks(deviceId, nextMeta.seq, result.cursor);
      const localSnapPayload = serializeLocalSnapshot(hydrated, snapWatermarks);
      // The same state for a build from before packed snapshots: after a rollback, its own older
      // one would open without the history this device now holds only in a snapshot.
      const plainSnapPayload = serializeCollectionState(hydrated, snapWatermarks);
      // Moved now, when the snapshot is decided, not after its queued write: an edit queued
      // meanwhile may take its own snapshot, and the write must not move the counter back below it
      // (R10). Not given back on failure: the hydrated state reaches storage only through this
      // snapshot, so the persist queue keeps the write and runs it again (retryFailed).
      claimLocalSnapshot(ctx.lastLocalSnapshotCountRef, getTotalAppliedEventCount(hydrated));

      void ctx.enqueuePersist(async () => {
        if (result.pulledEvents.length > 0) {
          await ctx.platform.storage.appendEvents(result.pulledEvents);
        }
        // The hydrated state only reaches storage through this snapshot. When a rebuild keeps the
        // snapshot, the cursor must not move past it either: the next sync after reload pulls again.
        if (!(await snapshotWriteAllowed(ctx.platform.storage, ctx.startedAtMs))) return;
        // Data first, then meta, cursor last (CS-02): a crash or quota error at any step leaves a
        // cursor that claims nothing the device doesn't hold, so the next sync bootstraps or pulls
        // the history again instead of skipping it for good.
        const maxLocalSeq = await ctx.platform.storage.getMaxLocalSeq();
        const saved = { localSeq: maxLocalSeq, savedAt: Date.now() };
        // Only a rollback reads it, so a full disk must not stop the snapshot this build needs.
        await ctx.platform.storage
          .setLocalSnapshot({ snapshot: plainSnapPayload, ...saved })
          .catch((err: unknown) => console.warn('No snapshot saved for older builds:', err));
        await ctx.platform.storage.setLocalSnapshot({ snapshot: localSnapPayload, ...saved });
        await ctx.platform.storage.setDeviceMeta(nextMeta);
        await ctx.platform.storage.setSyncCursor(result.cursor);
      });
    } else if (result.pulledEvents.length > 0) {
      await applyRemoteEventsOffMainThread(ctx, result.pulledEvents, currentCursor);
      if (isStale()) return;
      ctx.onStateMutated(metaChanged ? nextMeta : undefined);

      const totalNow = getTotalAppliedEventCount(ctx.stateRef.current);
      // A large pull snapshots even when the counter isn't due yet, on purpose: those events are
      // all new to this device (so it is never a second snapshot of the same events), they arrive
      // in one batch the next boot would otherwise replay, and the claim below moves the counter
      // with it, so the next edit doesn't snapshot them again. "Large" grows with the collection,
      // as the local cadence does (syncPullSnapshotEvents).
      const cardCount = ctx.stateRef.current.cards.size;
      // A device that booted without part of its history saves none (`historyIncomplete`).
      const shouldSaveLocalSnapshot =
        !ctx.historyIncomplete &&
        (localSnapshotDue(ctx.lastLocalSnapshotCountRef, totalNow, cardCount) ||
          result.pulledEvents.length >= syncPullSnapshotEvents(cardCount));
      const localSnapPayload = shouldSaveLocalSnapshot
        ? serializeLocalSnapshot(
            ctx.stateRef.current,
            buildWatermarks(deviceId, nextMeta.seq, result.cursor),
          )
        : null;
      // Moved when the snapshot is decided, as a local edit does, so an edit queued before this
      // write runs doesn't take a second snapshot of the same events (R10); given back if the
      // write fails, so the next snapshot isn't a whole cadence late. A write a Check rebuild
      // refuses keeps it: this tab can write no snapshot again until it reloads.
      const releaseSnapshot = localSnapPayload
        ? claimLocalSnapshot(ctx.lastLocalSnapshotCountRef, totalNow)
        : undefined;

      void ctx.enqueuePersist(async () => {
        try {
          await ctx.platform.storage.appendEvents(result.pulledEvents);
          if (metaChanged) {
            await ctx.platform.storage.setDeviceMeta(nextMeta);
          }
          await ctx.platform.storage.setSyncCursor(result.cursor);
          if (
            localSnapPayload &&
            (await snapshotWriteAllowed(ctx.platform.storage, ctx.startedAtMs))
          ) {
            const maxLocalSeq = await ctx.platform.storage.getMaxLocalSeq();
            await ctx.platform.storage.setLocalSnapshot({
              snapshot: localSnapPayload,
              localSeq: maxLocalSeq,
              savedAt: Date.now(),
            });
          }
        } catch (err) {
          releaseSnapshot?.();
          throw err;
        }
      });
    } else {
      if (metaChanged || (result.pulledMediaCount ?? 0) > 0) {
        ctx.onStateMutated(metaChanged ? nextMeta : undefined);
      }
      void ctx.enqueuePersist(async () => {
        if (metaChanged) {
          await ctx.platform.storage.setDeviceMeta(nextMeta);
        }
        await ctx.platform.storage.setSyncCursor(result.cursor);
      });
    }

    const notice = result.message ?? result.pushWarnings?.[0] ?? result.pullWarnings?.[0];
    ctx.setSyncState({
      provider,
      status: result.readOnly ? 'upgrade_required' : 'synced',
      isOnline: isNavigatorOnline(),
      readOnly: result.readOnly,
      ...(result.cursor.lastSyncedAt !== undefined
        ? { lastSyncedAt: result.cursor.lastSyncedAt }
        : {}),
      ...(ctx.configRef.current.localFolderName !== undefined
        ? { localFolderName: ctx.configRef.current.localFolderName }
        : {}),
      pendingCount: Math.max(0, ctx.metaRef.current.seq - result.cursor.lastPushedSeq),
      // A segment another device wrote that could not be read is retried, and an own event too big
      // to upload holds back this device's push; say so in Settings.
      ...(notice !== undefined ? { errorMessage: notice } : {}),
      ...(result.cursor.knownDevices !== undefined
        ? { syncedDevices: result.cursor.knownDevices }
        : {}),
      lastPulledCount: result.pulledEvents.length,
      lastPushedCount: result.pushedEventCount,
    });
  } catch (err) {
    if (isStale()) return;
    const online = isNavigatorOnline();
    const msg = describeSyncError(err, online);
    let nextStatus: SyncUiStatus = 'error';
    if (isSyncTransportError(err)) {
      if (err.code === 'AUTH_REQUIRED' || err.code === 'PERMISSION_DENIED') {
        nextStatus = 'reconnect_required';
      } else if (err.code === 'NETWORK' && !online) {
        nextStatus = 'offline';
      }
    } else if (!online) {
      nextStatus = 'offline';
    }

    ctx.setSyncState((prev) => ({
      ...prev,
      isOnline: online,
      status: nextStatus,
      pendingCount: Math.max(
        0,
        ctx.metaRef.current.seq - (ctx.cursorRef.current?.lastPushedSeq ?? 0),
      ),
      errorMessage: msg,
    }));
  }
}

export async function connectLocalFolderSync(
  ctx: SyncRunnerContext,
  clearCollectionBinding: () => DeviceMeta,
): Promise<boolean> {
  const picked = await ctx.platform.pickLocalSyncFolder();
  if (!picked) return false;

  ctx.localFolderTransportRef.current = picked.transport;
  const nextConfig: SyncConfig = {
    provider: 'local_folder',
    connectedAt: Date.now(),
    localFolderName: picked.name,
  };
  ctx.configRef.current = nextConfig;

  const freshCursor = createInitialSyncCursor();
  ctx.cursorRef.current = freshCursor;
  const clearedMeta = clearCollectionBinding();

  await ctx.enqueuePersist(async () => {
    await ctx.platform.storage.setSyncConfig(nextConfig);
    await ctx.platform.storage.setSyncCursor(freshCursor);
    await ctx.platform.storage.setDeviceMeta(clearedMeta);
  });

  ctx.setSyncState((prev) => ({
    provider: 'local_folder',
    status: 'idle',
    isOnline: prev.isOnline,
    readOnly: false,
    localFolderName: picked.name,
    pendingCount: Math.max(0, ctx.metaRef.current.seq - freshCursor.lastPushedSeq),
    lastPulledCount: 0,
    lastPushedCount: 0,
  }));

  return true;
}

/**
 * Makes a signed-in cloud provider the active sync target without a page redirect (used after a
 * GIS tap-to-renew sign-in). A provider switch starts a fresh cursor and collection binding.
 */
export async function activateCloudProvider(
  ctx: SyncRunnerContext,
  provider: 'google_drive' | 'dropbox' | 'icloud' | 'onedrive',
  clearCollectionBinding: () => DeviceMeta,
): Promise<void> {
  if (ctx.configRef.current.provider === provider) return;
  const nextConfig: SyncConfig = { provider, connectedAt: Date.now() };
  ctx.configRef.current = nextConfig;
  const freshCursor = createInitialSyncCursor();
  ctx.cursorRef.current = freshCursor;
  const clearedMeta = clearCollectionBinding();
  await ctx.enqueuePersist(async () => {
    await ctx.platform.storage.setSyncConfig(nextConfig);
    await ctx.platform.storage.setSyncCursor(freshCursor);
    await ctx.platform.storage.setDeviceMeta(clearedMeta);
  });
  ctx.setSyncState((prev) => ({
    provider,
    status: 'idle',
    isOnline: prev.isOnline,
    readOnly: false,
    pendingCount: Math.max(0, ctx.metaRef.current.seq - freshCursor.lastPushedSeq),
    lastPulledCount: 0,
    lastPushedCount: 0,
  }));
}

export async function disconnectActiveSync(
  ctx: SyncRunnerContext,
  clearCollectionBinding: () => DeviceMeta,
): Promise<void> {
  const prevProvider = ctx.configRef.current.provider;
  if (prevProvider === 'google_drive') {
    const auth = await ctx.platform.getGoogleAuth();
    await auth.signOut();
  } else if (prevProvider === 'dropbox' && ctx.platform.getDropboxAuth) {
    const auth = await ctx.platform.getDropboxAuth();
    await auth.signOut();
  } else if (prevProvider === 'onedrive' && ctx.platform.getOneDriveAuth) {
    const auth = await ctx.platform.getOneDriveAuth();
    await auth.signOut();
  } else if (prevProvider === 'local_folder') {
    ctx.localFolderTransportRef.current = null;
    await ctx.platform.disconnectLocalSyncFolder();
  }

  const nextConfig: SyncConfig = { provider: 'none' };
  ctx.configRef.current = nextConfig;
  const freshCursor = createInitialSyncCursor();
  ctx.cursorRef.current = freshCursor;
  const clearedMeta = clearCollectionBinding();

  await ctx.enqueuePersist(async () => {
    await ctx.platform.storage.setSyncConfig(nextConfig);
    await ctx.platform.storage.setSyncCursor(freshCursor);
    await ctx.platform.storage.setDeviceMeta(clearedMeta);
  });

  ctx.setSyncState({
    provider: 'none',
    status: 'disconnected',
    isOnline: isNavigatorOnline(),
    readOnly: false,
    pendingCount: 0,
    lastPulledCount: 0,
    lastPushedCount: 0,
  });
}
