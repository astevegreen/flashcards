import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@flash/core';
import type { FlashEvent, SerializedCollectionState } from '@flash/core';
import type { ReplayWorkerClient } from '@flash/platform';

const hydrateSpy = vi.hoisted(() => ({ calls: [] as unknown[] }));

vi.mock('@flash/core', async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return {
    ...actual,
    deserializeCollectionState: (...args: Parameters<typeof actual.deserializeCollectionState>) => {
      hydrateSpy.calls.push(args[1]);
      return actual.deserializeCollectionState(...args);
    },
  };
});

interface Scope {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

/**
 * The worker module and the client wired together the way a browser does it: every message
 * crosses as a structured clone, so the worker never holds the caller's objects.
 */
async function startWorker(): Promise<ReplayWorkerClient> {
  const scope: Scope = { onmessage: null, postMessage: () => undefined };
  let client: { onmessage: ((ev: { data: unknown }) => void) | null } | undefined;
  class FakeWorker {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: unknown = null;
    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- the scope answers this worker.
      client = this;
    }
    postMessage(message: unknown) {
      const data = structuredClone(message);
      queueMicrotask(() => scope.onmessage?.({ data }));
    }
    terminate() {}
  }
  scope.postMessage = (message) => {
    const data = structuredClone(message);
    queueMicrotask(() => client?.onmessage?.({ data }));
  };
  vi.stubGlobal('self', scope);
  vi.stubGlobal('Worker', FakeWorker);
  await import('../src/workers/replay.worker.ts');
  const { createWebReplayWorker } = await import('../src/workers/replay-client.ts');
  const worker = createWebReplayWorker();
  if (!worker) throw new Error('no replay worker');
  return worker;
}

/** Uuid-shaped, as the app makes them, so the review is packed. */
const REVIEW_ID = '01941f29-7c00-7000-8000-000000000001';
const DAY = 24 * 60 * 60 * 1000;

function sampleSnapshot(): {
  snapshot: SerializedCollectionState;
  state: core.CollectionState;
  review: FlashEvent;
} {
  const factory = core.createEventFactory('dev-a', 0, core.createHlcState('dev-a', 0));
  const state = core.applyEvents(
    core.createEmptyState(),
    core.buildSampleDeckEvents(factory, core.SAMPLE_SEED_EPOCH_MS),
  );
  const cardId = [...state.cards.keys()][0] ?? '';
  const at = core.SAMPLE_SEED_EPOCH_MS + DAY;
  const review = factory.create(
    'ReviewRecorded',
    {
      review_id: REVIEW_ID,
      card_id: cardId,
      rating: 3,
      reviewed_at: at,
      tz_offset: 0,
      duration_ms: 1000,
      answer_mode: 'flip',
      fsrs_params_version: 0,
      resulting_due_at: at + DAY,
    },
    at,
  );
  return { snapshot: core.serializeCollectionState(state), state, review };
}

describe('replay worker owned hydrate', () => {
  beforeEach(() => {
    vi.resetModules();
    hydrateSpy.calls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hydrates its structured-clone copy with { owned: true } and gives the same patch as a copying hydrate', async () => {
    const { snapshot, review } = sampleSnapshot();
    const expected = core.computeStatePatch(
      core.deserializeCollectionState(structuredClone(snapshot)),
      [review],
    );
    hydrateSpy.calls.length = 0;

    const worker = await startWorker();
    await worker.hydrate(snapshot);
    expect(hydrateSpy.calls).toEqual([{ owned: true }]);
    expect(await worker.apply([review])).toEqual(expected);
    worker.terminate();
  });

  it('takes the packed snapshot a sync sends, with an earlier review of the card in it', async () => {
    const { state, review } = sampleSnapshot();
    core.applyEvents(state, [review]);
    const undo = core
      .createEventFactory('dev-a', 900, core.createHlcState('dev-a', core.SAMPLE_SEED_EPOCH_MS))
      .create('ReviewUndone', { review_id: REVIEW_ID }, core.SAMPLE_SEED_EPOCH_MS + 2 * DAY);
    const packed = core.serializeLocalSnapshot(state);
    expect(packed.packedReviews.raw).toEqual([]);
    const expected = core.computeStatePatch(
      core.deserializeCollectionState(core.serializeCollectionState(state)),
      [undo],
    );
    expect(expected.changedCards.length).toBeGreaterThan(0);

    const worker = await startWorker();
    await worker.hydrate(packed);
    expect(await worker.apply([undo])).toEqual(expected);
    worker.terminate();
  });

  it("never aliases the caller's snapshot: edits on either side stay apart", async () => {
    const { snapshot, review } = sampleSnapshot();
    const before = structuredClone(snapshot);
    const expected = core.computeStatePatch(
      core.deserializeCollectionState(structuredClone(snapshot)),
      [review],
    );

    const worker = await startWorker();
    await worker.hydrate(snapshot);
    // The caller changes its copy after the hand-off; the worker's state must not see it.
    const card = snapshot.cards[0];
    if (!card) throw new Error('sample data changed: no card');
    card.schedule.reps = 99;
    snapshot.reviewsByCard = {};
    expect(await worker.apply([review])).toEqual(expected);
    // And the worker's replay (which mutates its owned state) left the caller's objects alone.
    card.schedule.reps = before.cards[0]?.schedule.reps ?? 0;
    snapshot.reviewsByCard = before.reviewsByCard;
    expect(snapshot).toEqual(before);
    worker.terminate();
  });
});
