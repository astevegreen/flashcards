// @vitest-environment happy-dom
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellNotices } from '../src/layout/ShellNotices.tsx';
import {
  LOCAL_SNAPSHOT_EVERY_EVENTS,
  localSnapshotEveryEvents,
} from '../src/state/localSnapshotCounter.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
});

/** Emits `count` local DeckCreated events in one edit, as the app's own screens do. */
function deckEmitter(m: Mounted): (count: number) => Promise<void> {
  let n = 0;
  return async (count) => {
    const f = m.app().getEventFactory();
    const events = Array.from({ length: count }, () => {
      n += 1;
      return f.create(
        'DeckCreated',
        {
          deck_id: `d${n}`,
          name: `d${n}`,
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
        },
        1_000 + n,
      );
    });
    await act(async () => m.app().emitEvents(events));
    await flush();
  };
}

describe('a local edit whose snapshot write fails gives the counter back (R10)', () => {
  it.each([
    ['appendEvents then setDeviceMeta', false],
    ['appendEventsWithMeta (one transaction)', true],
  ])('lets the next edit take the snapshot after a failed %s', async (_path, withMeta) => {
    const storage = createMemoryStorage();
    if (withMeta) {
      const appendedWithMeta: unknown[] = [];
      storage.appendEventsWithMeta = async (events) => {
        if (storage.failAppend) throw storage.failAppend;
        appendedWithMeta.push(events);
      };
      storage.appendEvents = () => Promise.reject(new Error('the one-transaction path is used'));
    }
    const saved: unknown[] = [];
    storage.setLocalSnapshot = async (s) => {
      saved.push(s);
    };
    mounted = await mountWithApp(null, { platform: createTestPlatform(storage) });
    const m = mounted;
    const emit = deckEmitter(m);

    // Due: the first time, this edit may only load the snapshot code; the next one snapshots.
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    await emit(1);
    expect(saved.length).toBeGreaterThan(0);
    const before = saved.length;

    // Due again, and its write fails: no snapshot is saved.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.failAppend = new Error('QuotaExceededError');
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    expect(m.app().persistFailed).toBe(true);
    expect(saved).toHaveLength(before);

    // The claim came back, so the very next edit takes it.
    storage.failAppend = undefined;
    await emit(1);
    expect(saved).toHaveLength(before + 1);
  });
});

/** One deck of `notes` vocabulary notes, from another device. */
function bigDeckEvents(notes: number): FlashEvent[] {
  const factory = createEventFactory('seed-dev', 0, createHlcState('seed-dev', 0));
  const events: FlashEvent[] = [
    factory.create(
      'DeckCreated',
      {
        deck_id: 'big',
        name: 'Big',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
      },
      1,
    ),
  ];
  for (let i = 0; i < notes; i++) {
    events.push(
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId('big', `n${i}`),
          deck_id: 'big',
          source_key: `n${i}`,
          fields: { word: `w${i}`, meaning: `m${i}` },
          tags: [],
        },
        2,
      ),
    );
  }
  return events;
}

describe('local edits snapshot on the cadence for the collection size (perf plan item 5)', () => {
  it('a big collection waits past 200 events, then snapshots on its own cadence', async () => {
    const storage = createMemoryStorage();
    const saved: unknown[] = [];
    storage.setLocalSnapshot = async (s) => {
      saved.push(s);
    };
    mounted = await mountWithApp(null, {
      platform: createTestPlatform(storage),
      initialEvents: bigDeckEvents(5000),
    });
    const m = mounted;
    const every = localSnapshotEveryEvents(m.app().state.cards.size);
    expect(every).toBeGreaterThanOrEqual(500);
    const emit = deckEmitter(m);

    // Past the old 200-event cadence, twice over: no snapshot yet.
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    expect(saved).toHaveLength(0);

    // Due: the first time, this edit may only load the snapshot code; the next one snapshots.
    await emit(every - 2 * LOCAL_SNAPSHOT_EVERY_EVENTS);
    await emit(1);
    expect(saved).toHaveLength(1);
  });
});

describe('a device that booted with its history incomplete (cold-start-replay.ts)', () => {
  it('saves its edits but never a local snapshot, and says why', async () => {
    const storage = createMemoryStorage();
    const saved: unknown[] = [];
    storage.setLocalSnapshot = async (s) => {
      saved.push(s);
    };
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
      platform: createTestPlatform(storage),
      historyIncomplete: true,
    });
    const m = mounted;
    expect(m.app().historyIncomplete).toBe(true);
    const emit = deckEmitter(m);
    // Due twice over (the first due edit may only load the snapshot code).
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    await emit(LOCAL_SNAPSHOT_EVERY_EVENTS);
    await emit(1);
    expect(storage.appended.flat()).toHaveLength(2 * LOCAL_SNAPSHOT_EVERY_EVENTS + 1);
    expect(saved).toEqual([]);
    const notice = await vi.waitFor(() => {
      const el = m.container.querySelector('[data-testid="history-incomplete-notice"]');
      expect(el).not.toBeNull();
      return el;
    });
    expect(notice?.textContent).toContain("history couldn't be read");
  });

  it.each([
    ['a normal boot saves a snapshot', false],
    ['an incomplete history saves none', true],
  ])('retrying failed writes: %s', async (_label, historyIncomplete) => {
    const storage = createMemoryStorage();
    const saved: unknown[] = [];
    storage.setLocalSnapshot = async (s) => {
      saved.push(s);
    };
    let metaWrites = 0;
    storage.setDeviceMeta = async () => {
      metaWrites += 1;
    };
    mounted = await mountWithApp(null, {
      platform: createTestPlatform(storage),
      historyIncomplete,
    });
    const m = mounted;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.failAppend = new Error('QuotaExceededError');
    await deckEmitter(m)(1);
    await vi.waitFor(() => expect(m.app().persistFailed).toBe(true));

    storage.failAppend = undefined;
    const metaBefore = metaWrites;
    await act(async () => m.app().retryPersist());
    await vi.waitFor(() => expect(storage.appended.flat()).toHaveLength(1));
    await vi.waitFor(() => expect(metaWrites).toBeGreaterThan(metaBefore));
    if (historyIncomplete) {
      await flush(10);
      await m.app().whenSaved();
      expect(saved).toEqual([]);
    } else {
      await vi.waitFor(() => expect(saved).toHaveLength(1));
    }
  });

  it('shows no notice on a normal boot', async () => {
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />);
    expect(mounted.app().historyIncomplete).toBe(false);
    expect(mounted.container.querySelector('[data-testid="history-incomplete-notice"]')).toBeNull();
  });
});
