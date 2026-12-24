import {
  applyEvents,
  applyEventsWithDiff,
  compareHlc,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deserializeCollectionState,
  getTotalAppliedEventCount,
  isPackedSnapshot,
  serializeCollectionState,
  BUILTIN_NOTE_TYPE_IDS,
  type CollectionState,
  type FlashEvent,
  type SyncCursorState,
} from '@flash/core';
import { createInitialSyncCursor, runSync } from '@flash/core/sync';
import type { DeviceMeta, LocalSnapshotRecord } from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { memoryTransport } from './helpers/memory-transport.ts';
import { maxStateHlc, runSyncCycle, type SyncRunnerContext } from '../src/state/syncRunner.ts';
import type { SyncUiState } from '../src/state/useSyncController.ts';

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

/**
 * Device `dev-b` pushes `events` and a cloud snapshot of the first `snapshotUpTo` of them; the
 * rest stay in segments after it, so a bootstrapping device pulls them too.
 */
async function remoteStore(
  events: (fb: ReturnType<typeof createEventFactory>) => FlashEvent[],
  snapshotUpTo: number,
  t0 = T0,
) {
  const transport = memoryTransport();
  const all = events(createEventFactory('dev-b', 0, createHlcState('dev-b', t0)));
  const covered = all.slice(0, snapshotUpTo);
  const stateB = applyEvents(createEmptyState(), covered);
  const first = await runSync({
    transport,
    deviceId: 'dev-b',
    cursor: createInitialSyncCursor(),
    localOwnSeq: snapshotUpTo,
    currentTotalEvents: covered.length,
    snapshotThreshold: 1,
    nowMs: () => t0 + 10,
    getLocalEventsAfterSeq: async (after) => covered.filter((e) => e.seq > after),
    buildSnapshotState: async () => ({
      state: serializeCollectionState(stateB, { 'dev-b': snapshotUpTo }),
      totalEvents: getTotalAppliedEventCount(stateB),
      watermarks: { 'dev-b': snapshotUpTo },
    }),
  });
  if (all.length > snapshotUpTo) {
    await runSync({
      transport,
      deviceId: 'dev-b',
      cursor: first.cursor,
      localOwnSeq: all.length,
      currentTotalEvents: all.length,
      snapshotThreshold: Number.MAX_SAFE_INTEGER,
      nowMs: () => t0 + 20,
      getLocalEventsAfterSeq: async (after) => all.filter((e) => e.seq > after),
      buildSnapshotState: async () => {
        throw new Error('no second snapshot');
      },
    });
  }
  return transport;
}

const created = (fb: ReturnType<typeof createEventFactory>, at: number) =>
  fb.create(
    'DeckCreated',
    {
      deck_id: 'd-remote',
      name: 'first',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: at,
    },
    at,
  );

type WriteStep = 'appendEvents' | 'setLocalSnapshot' | 'setDeviceMeta' | 'setSyncCursor';

/** What survives on the device's disk: the event log, local snapshot, meta and cursor. */
function memoryDisk() {
  return {
    log: [] as FlashEvent[],
    snapshot: undefined as LocalSnapshotRecord | undefined,
    /** Every snapshot saved, in order. */
    saved: [] as LocalSnapshotRecord[],
    /** Refuses a plain snapshot, as a full disk would. */
    refusePlain: false,
    meta: undefined as DeviceMeta | undefined,
    cursor: undefined as SyncCursorState | undefined,
  };
}
type Disk = ReturnType<typeof memoryDisk>;

/** Boots from `disk` as the app does after a restart, then runs one sync whose `failAt` write throws. */
async function bootAndSync(
  transport: ReturnType<typeof memoryTransport>,
  disk: Disk,
  failAt?: WriteStep,
) {
  const fail = (step: WriteStep) => {
    if (step === failAt) throw new Error(`killed at ${step}`);
  };
  const storage = new Proxy(
    {
      getKv: async () => undefined,
      getSyncCursor: async () => disk.cursor,
      getMaxLocalSeq: async () => disk.log.filter((e) => e.device === 'dev-a').length,
      getDeviceEventsAfterSeq: async (device: string, after: number) =>
        disk.log.filter((e) => e.device === device && e.seq > after),
      appendEvents: async (events: FlashEvent[]) => {
        fail('appendEvents');
        const ids = new Set(disk.log.map((e) => e.id));
        disk.log.push(...events.filter((e) => !ids.has(e.id)));
      },
      setLocalSnapshot: async (record: LocalSnapshotRecord) => {
        fail('setLocalSnapshot');
        if (disk.refusePlain && !isPackedSnapshot(record.snapshot)) throw new Error('quota');
        disk.snapshot = record;
        disk.saved.push(record);
      },
      setDeviceMeta: async (meta: DeviceMeta) => {
        fail('setDeviceMeta');
        disk.meta = meta;
      },
      setSyncCursor: async (cursor: SyncCursorState) => {
        fail('setSyncCursor');
        disk.cursor = cursor;
      },
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return async () => undefined;
      },
    },
  );
  const meta = disk.meta ?? { deviceId: 'dev-a', seq: 0, hlc: createHlcState('dev-a', T0) };
  const ref = <T>(current: T) => ({ current });
  let queue = Promise.resolve();
  const failures: unknown[] = [];
  let syncState = { provider: 'dropbox', status: 'syncing' } as SyncUiState;
  const ctx = {
    platform: { storage, createDropboxTransport: async () => transport },
    stateRef: ref(bootState(disk)),
    metaRef: ref(meta),
    factoryRef: ref(createEventFactory('dev-a', meta.seq, meta.hlc)),
    configRef: ref({ provider: 'dropbox' }),
    cursorRef: ref(undefined),
    localFolderTransportRef: ref(null),
    workerRef: ref(null),
    workerHydratedRef: ref(false),
    workerTrackingLocalRef: ref(false),
    pendingWorkerLocalEventsRef: ref([]),
    reviewsSinceSyncRef: ref(0),
    lastLocalSnapshotCountRef: ref(0),
    lastSyncCompletedAtRef: ref(0),
    collectionChoiceEpochRef: ref(0),
    enqueuePersist: (task: () => Promise<void>) => {
      queue = queue.then(task).catch((err: unknown) => {
        failures.push(err);
      });
      return queue;
    },
    onStateMutated: () => {},
    onReplaceState: (next: CollectionState, nextMeta: DeviceMeta) => {
      ctx.stateRef.current = next;
      ctx.metaRef.current = nextMeta;
    },
    setSyncState: (next: SyncUiState | ((p: SyncUiState) => SyncUiState)) => {
      syncState = typeof next === 'function' ? next(syncState) : next;
    },
  } as unknown as SyncRunnerContext;

  await runSyncCycle(ctx, 'dropbox');
  await queue;
  expect(syncState.errorMessage).toBeUndefined();
  return { ctx, failures };
}

/** The collection a restart rebuilds: the local snapshot with the log over it, or the log alone. */
function bootState(disk: Disk): CollectionState {
  if (!disk.snapshot) return applyEvents(createEmptyState(), disk.log);
  const state = deserializeCollectionState(disk.snapshot.snapshot);
  applyEventsWithDiff(state, disk.log);
  return state;
}

/** What a restart sees: the decks, the LWW registers and the cursor's watermarks. */
function durableView(disk: Disk) {
  const state = bootState(disk);
  return {
    decks: [...state.decks.values()].map((d) => [d.id, d.name]),
    fieldHlcs: [...state.fieldHlcs.entries()].sort(([a], [b]) => compareHlc(a, b)),
    watermarks: disk.cursor?.remoteWatermarks,
    collectionId: disk.meta?.collectionId,
  };
}

describe('a first sync that bootstraps from a cloud snapshot survives a crash at any write (CS-02)', () => {
  const remote = () =>
    remoteStore(
      (fb) => [
        created(fb, T0),
        fb.create('DeckSettingsChanged', { deck_id: 'd-remote', name: 'renamed' }, T0 + 5),
      ],
      1,
    );

  it.each<WriteStep>(['appendEvents', 'setLocalSnapshot', 'setDeviceMeta', 'setSyncCursor'])(
    'killed at %s, the next start and sync end where a clean run does',
    async (failAt) => {
      const transport = await remote();
      // The clean run syncs with a copy of the same store, so both join the same collection.
      const copy = memoryTransport();
      for (const [path, data] of transport.files) copy.files.set(path, data);
      const clean = memoryDisk();
      const cleanRun = await bootAndSync(copy, clean);
      expect(cleanRun.failures).toEqual([]);
      const expected = durableView(clean);
      expect(expected.decks).toEqual([['d-remote', 'renamed']]);
      expect(expected.watermarks).toEqual({ 'dev-b': 2 });
      expect(expected.collectionId).toBeDefined();

      const disk = memoryDisk();
      const crashed = await bootAndSync(transport, disk, failAt);
      expect(crashed.failures).toHaveLength(1);
      // Nothing written before the data: the cursor never claims history the device lacks.
      expect(disk.cursor).toBeUndefined();

      const rerun = await bootAndSync(transport, disk);
      expect(rerun.failures).toEqual([]);
      expect(durableView(disk)).toEqual(expected);
    },
  );
});

describe('a bootstrap also leaves a snapshot an older build can read (packed snapshots)', () => {
  const remote = () => remoteStore((fb) => [created(fb, T0)], 1);

  it('the plain one first, then the packed one, both with the whole collection', async () => {
    const disk = memoryDisk();
    await bootAndSync(await remote(), disk);
    expect(disk.saved.map((r) => isPackedSnapshot(r.snapshot))).toEqual([false, true]);
    for (const { snapshot } of disk.saved) {
      expect([...deserializeCollectionState(snapshot).decks.keys()]).toEqual(['d-remote']);
    }
  });

  it('no room for the plain one: the packed one, the meta and the cursor are still saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const disk = memoryDisk();
    disk.refusePlain = true;
    const { failures } = await bootAndSync(await remote(), disk);
    expect(failures).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(disk.saved.map((r) => isPackedSnapshot(r.snapshot))).toEqual([true]);
    expect(disk.cursor?.remoteWatermarks).toEqual({ 'dev-b': 1 });
    warn.mockRestore();
  });
});

describe('a bootstrap merges the hydrated snapshot into the local clock (CS-05)', () => {
  it('an edit made after hydrate sorts after every HLC in the snapshot, and wins LWW', async () => {
    // The other device's clock runs ten minutes ahead of this one's.
    const ahead = Date.now() + 10 * 60_000;
    const transport = await remoteStore(
      (fb) => [
        created(fb, ahead),
        fb.create('DeckSettingsChanged', { deck_id: 'd-remote', name: 'theirs' }, ahead + 5),
      ],
      2,
      ahead,
    );
    const { ctx } = await bootAndSync(transport, memoryDisk());
    const hydrated = ctx.stateRef.current;
    expect(hydrated.decks.get('d-remote')?.name).toBe('theirs');

    const mine = ctx.factoryRef.current.create(
      'DeckSettingsChanged',
      { deck_id: 'd-remote', name: 'mine' },
      Date.now(),
    );
    const newest = maxStateHlc(hydrated);
    expect(newest).toBeDefined();
    expect(compareHlc(mine.hlc, newest ?? '')).toBeGreaterThan(0);
    applyEventsWithDiff(hydrated, [mine]);
    expect(hydrated.decks.get('d-remote')?.name).toBe('mine');
  });

  it('maxStateHlc reads registers and reviews, and is undefined for an empty state', () => {
    expect(maxStateHlc(createEmptyState())).toBeUndefined();
    const fb = createEventFactory('dev-b', 0, createHlcState('dev-b', T0));
    const state = applyEvents(createEmptyState(), [
      created(fb, T0),
      fb.create(
        'NoteUpserted',
        {
          note_id: 'n1',
          deck_id: 'd-remote',
          source_key: 'k1',
          fields: { word: 'w', meaning: 'm' },
        },
        T0 + 1,
      ),
    ]);
    const registers = [...state.fieldHlcs.values()].sort(compareHlc);
    expect(maxStateHlc(state)).toBe(registers.at(-1));

    const [cardId] = state.cards.keys();
    const review = fb.create(
      'ReviewRecorded',
      {
        review_id: 'r1',
        card_id: cardId ?? '',
        rating: 3,
        reviewed_at: T0 + 60_000,
        tz_offset: 0,
        duration_ms: 1000,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: T0 + 86_400_000,
      },
      T0 + 60_000,
    );
    applyEventsWithDiff(state, [review]);
    expect(compareHlc(review.hlc, registers.at(-1) ?? '')).toBeGreaterThan(0);
    expect(maxStateHlc(state)).toBe(review.hlc);
  });
});
