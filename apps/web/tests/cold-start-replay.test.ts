import { createEventFactory, createHlcState } from '@flash/core';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import { describe, expect, it, vi } from 'vitest';
import { planColdStart } from '../src/cold-start-replay.ts';
import { DEVICE, deviceLog, snapshotOf } from './helpers/cold-start-fixtures.ts';

describe('planColdStart (cold-start hydration in main.tsx)', () => {
  it('a current snapshot is hydrated and the log is never read', async () => {
    const log = deviceLog();
    const record = snapshotOf(log);
    const getAllEvents = vi.fn(async () => log);
    const plan = await planColdStart(record, getAllEvents);
    expect(plan).toEqual({ snapshot: record, replayedLog: undefined, resave: false });
    expect(getAllEvents).not.toHaveBeenCalled();
  });

  it('an old-format snapshot whose log is complete is dropped for a replay of that log', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, 2);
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
    expect(plan).toEqual({ snapshot: record, replayedLog: undefined, resave: true });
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
    expect((await planColdStart(record, getAllEvents)).resave).toBe(false);
    expect(getAllEvents).not.toHaveBeenCalled();
  });
});
