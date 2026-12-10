import {
  applyEvents,
  applyEventsWithDiff,
  BUILTIN_NOTE_TYPE_IDS,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deserializeCollectionState,
  getTotalAppliedEventCount,
  serializeCollectionState,
  type FlashEvent,
} from '@flash/core';
import { describe, expect, it } from 'vitest';
import { createLiveCollection } from '../src/state/liveCollection.ts';

const meta = () => ({ deviceId: 'dev', seq: 0, hlc: createHlcState('dev', 0) });

function deckEvents(count: number): FlashEvent[] {
  const factory = createEventFactory('dev', 0, createHlcState('dev', 0));
  return Array.from({ length: count }, (_, i) =>
    factory.create(
      'DeckCreated',
      {
        deck_id: `d${i}`,
        name: `d${i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
      },
      1_000 + i,
    ),
  );
}

describe('the local snapshot counter at boot', () => {
  it('starts at the snapshot total, so the delta replayed at boot counts towards the next one', () => {
    const events = deckEvents(300);
    const snapshot = serializeCollectionState(
      applyEvents(createEmptyState(), events.slice(0, 120)),
    );
    const state = deserializeCollectionState(snapshot);
    applyEventsWithDiff(state, events.slice(120));
    expect(getTotalAppliedEventCount(state)).toBe(300);

    const live = createLiveCollection(state, meta(), undefined);
    expect(live.lastLocalSnapshotCountRef.current).toBe(120);
  });

  it('starts at the total after a full replay, which main.tsx snapshots itself', () => {
    const state = applyEvents(createEmptyState(), deckEvents(250));
    const live = createLiveCollection(state, meta(), undefined);
    expect(live.lastLocalSnapshotCountRef.current).toBe(250);
  });
});
