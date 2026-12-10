import { describe, expect, it } from 'vitest';
import {
  LOCAL_SNAPSHOT_EVERY_EVENTS,
  LOCAL_SNAPSHOT_MAX_EVERY_EVENTS,
  localSnapshotDue,
  localSnapshotEveryEvents,
  SYNC_PULL_SNAPSHOT_EVENTS,
  syncPullSnapshotEvents,
} from '../src/state/localSnapshotCounter.ts';

/**
 * R10: AppProvider (local edits) and syncRunner (pulled events) read and set one counter. Each
 * writer below does what its call site does: check `localSnapshotDue`, and on a snapshot set the
 * counter to the total it saved.
 */
function writers() {
  const counter = { current: 0 };
  let total = 0;
  const saved: Array<{ by: 'edit' | 'sync'; at: number }> = [];
  const step = (by: 'edit' | 'sync', events: number) => {
    total += events;
    if (localSnapshotDue(counter, total, 0)) {
      saved.push({ by, at: total });
      counter.current = total;
    }
  };
  return {
    counter,
    saved,
    edit: (n: number) => step('edit', n),
    sync: (n: number) => step('sync', n),
  };
}

describe('one local snapshot counter for edits and syncs (R10)', () => {
  it('saves after a local edit and after a sync, never twice for the same events', () => {
    const w = writers();
    w.edit(LOCAL_SNAPSHOT_EVERY_EVENTS); // a big import: the edit saves one
    w.sync(50); // a sync right after has nothing new enough: no second snapshot
    w.edit(1);
    expect(w.saved).toEqual([{ by: 'edit', at: 200 }]);
    w.sync(LOCAL_SNAPSHOT_EVERY_EVENTS - 51); // 200 since the edit's snapshot, counted together
    expect(w.saved).toEqual([
      { by: 'edit', at: 200 },
      { by: 'sync', at: 400 },
    ]);
    w.edit(199); // the sync's snapshot counts for the edits too
    expect(w.saved).toHaveLength(2);
    w.edit(1);
    expect(w.saved.at(-1)).toEqual({ by: 'edit', at: 600 });
  });

  it('starts over after a reset or a hydrate sets the counter', () => {
    const w = writers();
    w.edit(150);
    w.counter.current = 150; // a hydrate set it to the hydrated state's total
    w.sync(199);
    expect(w.saved).toEqual([]);
    w.edit(1);
    expect(w.saved).toEqual([{ by: 'edit', at: 350 }]);
  });
});

describe('the local snapshot cadence grows with the collection (perf plan item 5)', () => {
  it.each([
    [0, 200],
    [1, 200],
    [150, 200],
    [2000, 200],
    [2001, 201],
    [5000, 500],
    [19_990, 1999],
    [20_000, 2000],
    [20_001, 2000],
    [50_000, 2000],
  ])('%i cards snapshot every %i events', (cards, every) => {
    expect(localSnapshotEveryEvents(cards)).toBe(every);
  });

  it('stays between the floor and the cap', () => {
    expect(localSnapshotEveryEvents(-5)).toBe(LOCAL_SNAPSHOT_EVERY_EVENTS);
    expect(localSnapshotEveryEvents(10_000_000)).toBe(LOCAL_SNAPSHOT_MAX_EVERY_EVENTS);
  });

  it('localSnapshotDue counts against the cadence for the card count', () => {
    const counter = { current: 1000 };
    expect(localSnapshotDue(counter, 1199, 150)).toBe(false);
    expect(localSnapshotDue(counter, 1200, 150)).toBe(true);
    expect(localSnapshotDue(counter, 1200, 5000)).toBe(false);
    expect(localSnapshotDue(counter, 1499, 5000)).toBe(false);
    expect(localSnapshotDue(counter, 1500, 5000)).toBe(true);
    expect(localSnapshotDue(counter, 2999, 50_000)).toBe(false);
    expect(localSnapshotDue(counter, 3000, 50_000)).toBe(true);
  });
});

describe('a large pull snapshots early at half the cadence (perf plan item 5)', () => {
  it.each([
    [0, 100],
    [2000, 100],
    [2001, 101],
    [5000, 250],
    [20_000, 1000],
    [50_000, 1000],
  ])('%i cards: a pull of %i events snapshots', (cards, events) => {
    expect(syncPullSnapshotEvents(cards)).toBe(events);
  });

  it('never drops below the floor', () => {
    expect(syncPullSnapshotEvents(-5)).toBe(SYNC_PULL_SNAPSHOT_EVENTS);
  });
});
