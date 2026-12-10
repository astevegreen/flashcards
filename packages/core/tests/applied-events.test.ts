import { describe, expect, it } from 'vitest';
import {
  forEachAppliedEvent,
  forgetAppliedEvent,
  markEventApplied,
} from '../src/events/applied-events.ts';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getTotalAppliedEventCount,
  replayAllEvents,
  type CollectionState,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import { compareCodeUnits } from '../src/compare.ts';
import { createHlcState } from '../src/hlc.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { FlashEvent } from '../src/events/types.ts';

const T0 = Date.UTC(2026, 11, 1);

function entries(state: CollectionState): [string, string, number][] {
  const out: [string, string, number][] = [];
  forEachAppliedEvent(state, (id, device, seq) => out.push([id, device, seq]));
  return out;
}

function deckEvents(device: string, count: number): FlashEvent[] {
  const f = createEventFactory(device, 0, createHlcState(device));
  return Array.from({ length: count }, (_, i) =>
    f.create(
      'DeckCreated',
      {
        deck_id: `${device}-deck-${i}`,
        name: `Deck ${i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0 + i,
      },
      T0 + i,
    ),
  );
}

describe('applied event origins', () => {
  it('records each id once, grouped by device, with its seq', () => {
    const state = createEmptyState();
    markEventApplied(state, 'e1', 'dev-a', 1);
    markEventApplied(state, 'e2', 'dev-b', 7);
    markEventApplied(state, 'e3', 'dev-a', 0);
    markEventApplied(state, 'e1', 'dev-c', 99);
    expect(state.appliedEventIds.size).toBe(3);
    expect(entries(state)).toEqual([
      ['e1', 'dev-a', 1],
      ['e3', 'dev-a', 0],
      ['e2', 'dev-b', 7],
    ]);
  });

  it('forgets an id from both the set and its origins, and can mark it again once', () => {
    const state = createEmptyState();
    markEventApplied(state, 'e1', 'dev-a', 1);
    markEventApplied(state, 'e2', 'dev-a', 2);
    forgetAppliedEvent(state, 'e1');
    forgetAppliedEvent(state, 'missing');
    expect([...state.appliedEventIds]).toEqual(['e2']);
    expect(entries(state)).toEqual([['e2', 'dev-a', 2]]);
    markEventApplied(state, 'e1', 'dev-a', 1);
    expect(entries(state)).toEqual([
      ['e2', 'dev-a', 2],
      ['e1', 'dev-a', 1],
    ]);
  });

  it('a replay records every applied event with its device and seq', () => {
    const events = [...deckEvents('dev-a', 3), ...deckEvents('dev-b', 2)];
    const state = replayAllEvents(events);
    const byId = (a: [string, string, number], b: [string, string, number]) =>
      compareCodeUnits(a[0], b[0]);
    expect(entries(state).sort(byId)).toEqual(
      events.map((e) => [e.id, e.device, e.seq] as [string, string, number]).sort(byId),
    );
  });

  it('a snapshot lists only events past its watermarks, and hydration skips their redelivery', () => {
    const a = deckEvents('dev-a', 4);
    const state = replayAllEvents(a);
    // Watermark covers seq 1-2; seq 3-4 go into seenEvents.
    const serialized = serializeCollectionState(state, { 'dev-a': 2 });
    expect(serialized.seenEvents?.map(([id]) => id)).toEqual(
      a
        .slice(2)
        .map((e) => e.id)
        .sort(compareCodeUnits),
    );
    const hydrated = deserializeCollectionState(JSON.parse(JSON.stringify(serialized)));
    expect(getTotalAppliedEventCount(hydrated)).toBe(4);
    applyEvents(hydrated, a);
    expect(getTotalAppliedEventCount(hydrated)).toBe(4);
    // Serializing the hydrated state again lists the same events.
    expect(serializeCollectionState(hydrated, { 'dev-a': 2 }).seenEvents).toEqual(
      serialized.seenEvents,
    );
  });

  it('a Worker patch carries the origins to the main-thread state', () => {
    const events = deckEvents('dev-a', 3);
    const worker = replayAllEvents(events.slice(0, 1));
    const main = replayAllEvents(events.slice(0, 1));
    const patch = computeStatePatch(worker, events.slice(1));
    mergeStatePatch(main, patch);
    expect(entries(main)).toEqual(entries(worker));
    expect(main.appliedEventIds).toEqual(worker.appliedEventIds);
  });
});
