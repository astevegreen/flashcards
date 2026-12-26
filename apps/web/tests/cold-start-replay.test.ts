import { createEventFactory, createHlcState, type FlashEvent } from '@flash/core';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import {
  isFullyPackedSnapshot,
  isPackedSnapshot,
  SERIALIZED_STATE_FORMAT_VERSION,
  type PackedCollectionStateV7,
} from '@flash/core/snapshot';
import type { LocalSnapshotRecord } from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { planColdStart } from '../src/cold-start-replay.ts';
import { DEVICE, deviceLog, snapshotOf } from './helpers/cold-start-fixtures.ts';

describe('planColdStart (cold-start hydration in main.tsx)', () => {
  it('a current snapshot is hydrated and the log is never read', async () => {
    const log = deviceLog();
    const record = snapshotOf(log);
    const getAllEvents = vi.fn(async () => log);
    const plan = await planColdStart(record, getAllEvents);
    expect(plan).toEqual({
      snapshot: record,
      replayedLog: undefined,
      resave: false,
      historyIncomplete: false,
    });
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('an old-format snapshot whose log is complete is dropped for a replay of that log', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, 2);
    if (!('fieldHlcs' in record.snapshot)) throw new Error('expected plain format 2 snapshot');
    expect(Object.keys(record.snapshot.fieldHlcs).some((k) => k.includes(':settings:'))).toBe(true);
    const getAllEvents = vi.fn(async () => log);
    const plan = await planColdStart(record, getAllEvents);
    expect(plan.snapshot).toBeUndefined();
    expect(plan.replayedLog).toBe(log);
    expect(getAllEvents).toHaveBeenCalledTimes(1);
  });

  it('an old-format snapshot whose log has a gap is kept and marked for a resave', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, 2);
    // Events the snapshot covers were pruned or never stored here: the log can't replace it.
    const partial = log.slice(1);
    const plan = await planColdStart(record, async () => partial);
    expect(plan).toEqual({
      snapshot: record,
      replayedLog: undefined,
      resave: true,
      historyIncomplete: false,
    });
  });

  it('a version 3 snapshot with a note field written after the seed epoch is replayed', async () => {
    const factory = createEventFactory(DEVICE, 0, createHlcState(DEVICE, 0));
    const seed = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
    const note = seed.find((e) => e.type === 'NoteUpserted');
    if (note?.type !== 'NoteUpserted') throw new Error('no sample note');
    // Before format 4 such a register may hold a starter seed an older build let beat an edit.
    const edit = factory.create(
      'NoteUpserted',
      { ...note.payload, fields: { [Object.keys(note.payload.fields)[0] ?? 'front']: 'mine' } },
      SAMPLE_SEED_EPOCH_MS + 60_000,
    );
    const log = [...seed, edit];
    const getAllEvents = vi.fn(async () => log);
    const plan = await planColdStart(snapshotOf(log, 3), getAllEvents);
    expect(plan.snapshot).toBeUndefined();
    expect(plan.replayedLog).toBe(log);
    // The same snapshot in the current format is hydrated as it is.
    expect((await planColdStart(snapshotOf(log), getAllEvents)).resave).toBe(false);
  });

  it('a version 2 snapshot with no deck settings register needs no replay', async () => {
    const factory = createEventFactory(DEVICE, 0, createHlcState(DEVICE, 0));
    const log = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
    const record = snapshotOf(log, 2);
    const getAllEvents = vi.fn(async () => log);
    const plan = await planColdStart(record, getAllEvents);
    expect(plan.snapshot).toBe(record);
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('a plain snapshot from the build before is hydrated, and saved again packed', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, SERIALIZED_STATE_FORMAT_VERSION);
    expect(record.snapshot).toHaveProperty('reviewsByCard');
    const getAllEvents = vi.fn(async () => log);
    expect(await planColdStart(record, getAllEvents)).toEqual({
      snapshot: record,
      replayedLog: undefined,
      resave: true,
      historyIncomplete: false,
    });
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('a format 7 (reviews-only packed) snapshot is hydrated and marked for resave in format 8', async () => {
    const log = deviceLog();
    const v8 = snapshotOf(log);
    const plain = snapshotOf(log, SERIALIZED_STATE_FORMAT_VERSION);
    if (!isFullyPackedSnapshot(v8.snapshot) || isPackedSnapshot(plain.snapshot)) {
      throw new Error('unexpected fixture shapes');
    }
    const v7Snapshot: PackedCollectionStateV7 = {
      ...plain.snapshot,
      packedReviews: v8.snapshot.packedReviews,
    };
    delete (v7Snapshot as unknown as { reviewsByCard?: unknown }).reviewsByCard;
    const v7Record: LocalSnapshotRecord = { ...v8, snapshot: v7Snapshot };
    const getAllEvents = vi.fn(async () => log);
    expect(await planColdStart(v7Record, getAllEvents)).toEqual({
      snapshot: v7Record,
      replayedLog: undefined,
      resave: true,
      historyIncomplete: false,
    });
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('a format 8 snapshot with damaged packedCards or packedFieldHlcs counts as unreadable', async () => {
    const log = deviceLog();
    const pulled = { [DEVICE]: log.length };
    const badCards = snapshotOf(log);
    if (!isFullyPackedSnapshot(badCards.snapshot)) throw new Error('not v8');
    badCards.snapshot.packedCards.columns = {
      ...badCards.snapshot.packedCards.columns,
      flags: new Uint8Array(999),
    };
    expect((await planColdStart(badCards, async () => log, pulled)).snapshot).toBeUndefined();

    const badHlcs = snapshotOf(log);
    if (!isFullyPackedSnapshot(badHlcs.snapshot)) throw new Error('not v8');
    badHlcs.snapshot.packedFieldHlcs.columns = {
      ...badHlcs.snapshot.packedFieldHlcs.columns,
      hlcIdx: new Uint32Array(999),
    };
    expect((await planColdStart(badHlcs, async () => log, pulled)).snapshot).toBeUndefined();
  });
});

describe('planColdStart: a snapshot the log may not cover (CS-02, CS-04)', () => {
  const NEWER = SERIALIZED_STATE_FORMAT_VERSION + 1;

  it('a snapshot from a newer build is never hydrated: a complete log replaces it', async () => {
    const log = deviceLog();
    const plan = await planColdStart(snapshotOf(log, NEWER), async () => log);
    expect(plan).toEqual({
      snapshot: undefined,
      replayedLog: log,
      resave: true,
      historyIncomplete: false,
    });
  });

  it('a newer build snapshot ahead of the log: the log is replayed, nothing saved over it', async () => {
    const log = deviceLog();
    // The snapshot covers the whole log; the stored log lacks its last two events (a newer
    // build that bootstrapped from a cloud snapshot holds history only there).
    const partial = log.slice(0, -2);
    const plan = await planColdStart(snapshotOf(log, NEWER), async () => partial);
    expect(plan).toEqual({
      snapshot: undefined,
      replayedLog: partial,
      resave: false,
      historyIncomplete: true,
    });
  });

  it('a current snapshot ahead of the log is hydrated: it holds that history', async () => {
    const log = deviceLog();
    const record = snapshotOf(log);
    const getAllEvents = vi.fn(async () => log.slice(0, -2));
    const plan = await planColdStart(record, getAllEvents, { [DEVICE]: log.length });
    expect(plan.snapshot).toBe(record);
    expect(plan.historyIncomplete).toBe(false);
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('no readable snapshot (a missing chunk) and a cursor ahead of the log: history incomplete', async () => {
    const log = deviceLog();
    const partial = log.slice(5);
    const plan = await planColdStart(undefined, async () => partial, { [DEVICE]: log.length });
    expect(plan).toEqual({
      snapshot: undefined,
      replayedLog: partial,
      resave: false,
      historyIncomplete: true,
    });
  });

  it('no readable snapshot and a cursor the log covers: the log is replayed as usual', async () => {
    const log = deviceLog();
    const plan = await planColdStart(undefined, async () => log, { [DEVICE]: log.length });
    expect(plan).toEqual({
      snapshot: undefined,
      replayedLog: log,
      resave: false,
      historyIncomplete: false,
    });
  });

  /** `log`'s snapshot with a review column cut short. */
  function damaged(log: FlashEvent[]): LocalSnapshotRecord {
    const record = snapshotOf(log);
    if (!isPackedSnapshot(record.snapshot)) throw new Error('not packed');
    const { packedReviews } = record.snapshot;
    packedReviews.columns = { ...packedReviews.columns, dueAt: new Float64Array(99) };
    return record;
  }

  it('a snapshot whose packed reviews are not whole counts as unreadable', async () => {
    const log = deviceLog();
    const pulled = { [DEVICE]: log.length };
    expect(await planColdStart(damaged(log), async () => log, pulled)).toEqual({
      snapshot: undefined,
      replayedLog: log,
      resave: false,
      historyIncomplete: false,
    });
    const partial = log.slice(5);
    const plan = await planColdStart(damaged(log), async () => partial, pulled);
    expect(plan.snapshot).toBeUndefined();
    expect(plan.historyIncomplete).toBe(true);
  });

  describe('an older snapshot read because the newest one could not be', () => {
    /** The older build's snapshot of the first `events` of `log`, as the storage hands it over. */
    const older = (log: FlashEvent[], events: number): LocalSnapshotRecord => ({
      ...snapshotOf(log.slice(0, events), SERIALIZED_STATE_FORMAT_VERSION),
      newerUnreadable: true,
    });

    it('is hydrated and saved again when it and the log hold all that was pulled', async () => {
      const log = deviceLog();
      const record = older(log, 5);
      // The log lacks what the snapshot holds, and has everything after it.
      const plan = await planColdStart(record, async () => log.slice(5), { [DEVICE]: log.length });
      expect(plan).toEqual({
        snapshot: record,
        replayedLog: undefined,
        resave: true,
        historyIncomplete: false,
      });
    });

    it('opens with incomplete history, saving nothing, when an event is in neither', async () => {
      const log = deviceLog();
      const record = older(log, 5);
      const gap = log.slice(6);
      const plan = await planColdStart(record, async () => gap, { [DEVICE]: log.length });
      expect(plan).toEqual({
        snapshot: record,
        replayedLog: undefined,
        resave: false,
        historyIncomplete: true,
      });
      // A device the snapshot never heard of counts too.
      const other = await planColdStart(record, async () => log.slice(5), { 'web-b': 1 });
      expect(other.historyIncomplete).toBe(true);
    });

    it('a second event with the same seq does not stand in for a missing one', async () => {
      const log = deviceLog();
      const record = older(log, 5);
      const [first, , ...rest] = log.slice(5);
      if (!first) throw new Error('log too short');
      const twice = [first, { ...first, id: `${first.id}-again` }, ...rest];
      const plan = await planColdStart(record, async () => twice, { [DEVICE]: log.length });
      expect(plan.historyIncomplete).toBe(true);
    });
  });

  it('no snapshot and nothing pulled: nothing to plan, and the log is not read here', async () => {
    const getAllEvents = vi.fn(async () => deviceLog());
    const plan = await planColdStart(undefined, getAllEvents, {});
    expect(plan.replayedLog).toBeUndefined();
    expect(plan.historyIncomplete).toBe(false);
    expect(getAllEvents).not.toHaveBeenCalled();
  });
});
