import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  computeStatePatch,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deserializeCollectionState,
  serializeCollectionState,
  type CollectionState,
  type FlashEvent,
} from '@flash/core';
import type { ReplayWorkerClient } from '@flash/platform';
import { describe, expect, it } from 'vitest';
import {
  applyRemoteEventsOffMainThread,
  MAIN_THREAD_PULL_MAX_EVENTS,
  type SyncRunnerContext,
} from '../src/state/syncRunner.ts';

const T0 = Date.UTC(2026, 11, 9, 9, 0, 0);

const deckEvents = (device: string, count: number, from = 0): FlashEvent[] => {
  const f = createEventFactory(device, 0, createHlcState(device, T0));
  return Array.from({ length: count }, (_, i) =>
    f.create(
      'DeckCreated',
      {
        deck_id: `${device}-${from + i}`,
        name: `${device}-${from + i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0 + i,
    ),
  );
};

/** Notes in the seed deck `dev-a-0`, so the pull changes cards. */
const noteEvents = (count: number): FlashEvent[] => {
  const f = createEventFactory('dev-c', 0, createHlcState('dev-c', T0 + 500));
  return Array.from({ length: count }, (_, i) =>
    f.create(
      'NoteUpserted',
      {
        note_id: `note-${i}`,
        deck_id: 'dev-a-0',
        source_key: `n${i}`,
        fields: { word: `w${i}`, meaning: `m${i}` },
      },
      T0 + 500 + i,
    ),
  );
};

/** A replay worker double that applies in its own copy of the state, as the real one does. */
function fakeWorker() {
  const calls = { created: 0, hydrate: 0, apply: 0 };
  let workerState: CollectionState = createEmptyState();
  const worker: ReplayWorkerClient = {
    async hydrate(snapshot) {
      calls.hydrate += 1;
      workerState = deserializeCollectionState(snapshot);
    },
    async apply(events) {
      calls.apply += 1;
      return structuredClone(computeStatePatch(workerState, events));
    },
    terminate() {},
  };
  return { calls, worker };
}

function context(seed: readonly FlashEvent[], hydrated = false) {
  const ref = <T>(current: T) => ({ current });
  const { calls, worker } = fakeWorker();
  const ctx = {
    platform: {
      createReplayWorker: async () => {
        calls.created += 1;
        return worker;
      },
    },
    stateRef: ref(applyEvents(createEmptyState(), seed)),
    metaRef: ref({ deviceId: 'dev-a', seq: 0 }),
    workerRef: ref(hydrated ? worker : null),
    workerHydratedRef: ref(hydrated),
    workerTrackingLocalRef: ref(hydrated),
    pendingWorkerLocalEventsRef: ref([] as FlashEvent[]),
  } as unknown as SyncRunnerContext;
  return { ctx, calls, worker };
}

const sorted = (d: { changedCardIds: string[]; removedCardIds: string[] }) => ({
  changed: [...d.changedCardIds].sort(compareCodeUnits),
  removed: [...d.removedCardIds].sort(compareCodeUnits),
});

describe('a pull applied while the replay worker is not hydrated', () => {
  const seed = deckEvents('dev-a', 3);

  it(`applies fewer than ${MAIN_THREAD_PULL_MAX_EVENTS} events on the main thread and leaves the worker alone`, async () => {
    const pulled = [...deckEvents('dev-b', 5), ...noteEvents(4)];
    const { ctx, calls } = context(seed);

    const diff = await applyRemoteEventsOffMainThread(ctx, pulled);

    expect(calls).toEqual({ created: 0, hydrate: 0, apply: 0 });
    expect(ctx.workerHydratedRef.current).toBe(false);
    expect(ctx.workerTrackingLocalRef.current).toBe(false);
    expect(ctx.stateRef.current.decks.size).toBe(8);

    // Same state and diff as the worker route gives for the same pull.
    const viaWorker = context(seed, true);
    await viaWorker.worker.hydrate(serializeCollectionState(viaWorker.ctx.stateRef.current));
    const workerDiff = await applyRemoteEventsOffMainThread(viaWorker.ctx, pulled);
    expect(viaWorker.calls.apply).toBe(1);
    expect(serializeCollectionState(ctx.stateRef.current)).toEqual(
      serializeCollectionState(viaWorker.ctx.stateRef.current),
    );
    expect(diff.changedCardIds.length).toBeGreaterThan(0);
    expect(sorted(diff)).toEqual(sorted(workerDiff));
  });

  it(`hydrates the worker for a pull of ${MAIN_THREAD_PULL_MAX_EVENTS} events`, async () => {
    const pulled = deckEvents('dev-b', MAIN_THREAD_PULL_MAX_EVENTS);
    const { ctx, calls } = context(seed);

    await applyRemoteEventsOffMainThread(ctx, pulled);

    expect(calls).toEqual({ created: 1, hydrate: 1, apply: 1 });
    expect(ctx.workerHydratedRef.current).toBe(true);
    expect(ctx.stateRef.current.decks.size).toBe(3 + MAIN_THREAD_PULL_MAX_EVENTS);
    const mainOnly = applyEvents(createEmptyState(), [...seed, ...pulled]);
    expect(serializeCollectionState(ctx.stateRef.current)).toEqual(
      serializeCollectionState(mainOnly),
    );
  });

  it('keeps feeding an already hydrated worker, even one event, so it stays in step', async () => {
    const { ctx, calls, worker } = context(seed, true);
    await worker.hydrate(serializeCollectionState(ctx.stateRef.current));
    calls.hydrate = 0;

    await applyRemoteEventsOffMainThread(ctx, deckEvents('dev-b', 1));

    expect(calls).toEqual({ created: 0, hydrate: 0, apply: 1 });
    expect(ctx.stateRef.current.decks.size).toBe(4);
  });
});
