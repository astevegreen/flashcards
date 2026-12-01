// @vitest-environment happy-dom
import {
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  createEventFactory,
  createHlcState,
  type DeckCreatedPayload,
  type FlashEvent,
} from '@flash/core';
import { createInitialSyncCursor, runSync } from '@flash/core/sync';
import { act, useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useApp } from '../src/state/AppContext.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  newCard,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';
import { memoryTransport } from './helpers/memory-transport.ts';
import { remoteWithSnapshot } from './helpers/remote-snapshot.ts';

// The provider's render reads its React state, never the live collection boxes: consumers that
// memoize on `[state, stateVersion]`, as the screens do, see every change that reaches the
// collection, from a local append, an Undo, a sync pull, a hydrate and a reset alike.

const T0 = Date.UTC(2026, 10, 30, 9, 0, 0);

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
});

let renders = 0;

/** Shows what the screens derive from the collection, memoized the way they do. */
function CollectionView({ cardId }: Readonly<{ cardId?: string }>) {
  const { state, stateVersion } = useApp();
  renders += 1;
  const view = useMemo(
    () => {
      const decks = [...state.decks.values()].map((d) => d.name).sort(compareCodeUnits);
      const reps = cardId ? (state.cards.get(cardId)?.schedule.reps ?? -1) : -1;
      return { decks, reps };
    },
    // The collection mutates in place: `stateVersion` says it changed (as in the screens).
    [cardId, state, stateVersion],
  );
  return (
    <>
      <output data-testid="decks">{view.decks.join('|')}</output>
      <output data-testid="reps">{view.reps}</output>
    </>
  );
}

const shown = (m: Mounted, id: 'decks' | 'reps') =>
  must(m.container.querySelector(`[data-testid="${id}"]`), id).textContent;

const deck = (id: string): DeckCreatedPayload => ({
  deck_id: id,
  name: id,
  note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
  language: 'ko',
});

/** Another device (`dev-b`) has pushed one DeckCreated and no snapshot. */
async function remoteWithDeck(id: string) {
  const transport = memoryTransport();
  const fb = createEventFactory('dev-b', 0, createHlcState('dev-b', T0));
  const events: FlashEvent[] = [fb.create('DeckCreated', deck(id), T0)];
  await runSync({
    transport,
    deviceId: 'dev-b',
    cursor: createInitialSyncCursor(),
    localOwnSeq: events.length,
    currentTotalEvents: events.length,
    snapshotThreshold: Number.MAX_SAFE_INTEGER,
    nowMs: () => T0 + 10,
    getLocalEventsAfterSeq: async (after) => events.filter((e) => e.seq > after),
    buildSnapshotState: async () => {
      throw new Error('no snapshot expected');
    },
  });
  return transport;
}

async function mountView(options: Parameters<typeof mountWithApp>[1] = {}) {
  renders = 0;
  mounted = await mountWithApp(<CollectionView />, options);
  return mounted;
}

describe('AppProvider hands consumers the collection through React state', () => {
  it('a rate reaches a memoized consumer in one render, and Undo brings it back', async () => {
    const m = await mountView({ initialEvents: sampleEvents() });
    const card = newCard(m);
    await m.rerender(<CollectionView cardId={card.id} />);
    expect(shown(m, 'reps')).toBe('0');

    const before = renders;
    await act(async () => m.app().rateCard(card, 3, 1000));
    expect(shown(m, 'reps')).toBe('1');
    // One render for the whole rate: undo stack, redo stack, meta and version batch together.
    expect(renders - before).toBe(1);
    // The persist that follows re-renders nothing.
    await m.app().whenSaved();
    await flush();
    expect(renders - before).toBe(1);

    await act(async () => {
      expect(m.app().undoLastReview()).toBe(true);
    });
    expect(shown(m, 'reps')).toBe('0');
    await act(async () => {
      expect(m.app().redoLastUndo()).toBe(true);
    });
    expect(shown(m, 'reps')).toBe('1');
    // Appends mutate the collection in place; render and getState() see the same object.
    expect(m.app().state).toBe(m.app().getState());
  });

  it('events from emitEvents reach the consumer', async () => {
    const m = await mountView();
    expect(shown(m, 'decks')).toBe('');
    const f = m.app().getEventFactory();
    await act(async () => m.app().emitEvents([f.create('DeckCreated', deck('local'), T0)]));
    expect(shown(m, 'decks')).toBe('local');
  });

  it('events a sync pulls in reach the consumer', async () => {
    const transport = await remoteWithDeck('remote');
    const m = await mountView({
      platform: createTestPlatform(createMemoryStorage(), {
        hasDeviceSlug: true,
        syncTransport: transport,
      }),
    });
    const f = m.app().getEventFactory();
    await act(async () => m.app().emitEvents([f.create('DeckCreated', deck('local'), T0 + 1)]));
    expect(shown(m, 'decks')).toBe('local');
    await act(async () => {
      await m.app().syncNow();
    });
    await flush();
    expect(shown(m, 'decks')).toBe('local|remote');
    expect(m.app().state).toBe(m.app().getState());
  });

  it('a collection a sync replaces (hydrate from a snapshot) reaches the consumer', async () => {
    const transport = await remoteWithSnapshot(T0, deck('snap'));
    const m = await mountView({
      platform: createTestPlatform(createMemoryStorage(), {
        hasDeviceSlug: true,
        syncTransport: transport,
      }),
    });
    const bootState = m.app().state;
    expect(shown(m, 'decks')).toBe('');
    await act(async () => {
      await m.app().syncNow();
    });
    await flush();
    expect(shown(m, 'decks')).toBe('snap');
    expect(m.app().state).toBe(m.app().getState());
    expect(m.app().state).not.toBe(bootState);
  });

  it('a reset hands the consumer the new empty collection', async () => {
    const m = await mountView({ initialEvents: sampleEvents() });
    const bootState = m.app().state;
    expect(shown(m, 'decks')).not.toBe('');
    await act(async () => {
      await m.app().resetLocalData();
    });
    await flush();
    expect(shown(m, 'decks')).toBe('');
    expect(m.app().state).not.toBe(bootState);
    expect(m.app().state).toBe(m.app().getState());
    // The next append lands in the new collection and still reaches the consumer.
    const f = m.app().getEventFactory();
    await act(async () => m.app().emitEvents([f.create('DeckCreated', deck('after'), T0)]));
    expect(shown(m, 'decks')).toBe('after');
  });
});
