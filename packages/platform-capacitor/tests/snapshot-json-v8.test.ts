import { describe, expect, it } from 'vitest';
import { applyEvents, createEmptyState, createEventFactory, createHlcState } from '@flash/core';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import {
  deserializeCollectionState,
  isFullyPackedSnapshot,
  serializeCollectionState,
  serializeLocalSnapshot,
} from '@flash/core/snapshot';
import { snapshotFromJson, snapshotToJson } from '../src/storage/snapshot-json.ts';

describe('Capacitor snapshotToJson / snapshotFromJson (format 8)', () => {
  it('round-trips a format 8 fully packed snapshot with typed arrays over base64 JSON', () => {
    const factory = createEventFactory('cap-a', 0, createHlcState('cap-a', SAMPLE_SEED_EPOCH_MS));
    const events = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
    const state = applyEvents(createEmptyState(), events);

    const packed = serializeLocalSnapshot(state, { 'cap-a': events.length });
    const json = snapshotToJson(packed);
    const restored = snapshotFromJson(json);
    expect(isFullyPackedSnapshot(restored)).toBe(true);
    expect(
      serializeCollectionState(deserializeCollectionState(restored), { 'cap-a': events.length }),
    ).toEqual(serializeCollectionState(state, { 'cap-a': events.length }));

    // Corrupted card or fieldHlc columns fail fast on decode.
    const parsed = JSON.parse(json) as {
      packedCards: { columns: Record<string, unknown> };
      packedFieldHlcs: { columns: Record<string, unknown> };
    };
    const badCards = structuredClone(parsed);
    badCards.packedCards.columns.flags = 123;
    expect(() => snapshotFromJson(JSON.stringify(badCards))).toThrow(/card column flags/);

    const badHlcs = structuredClone(parsed);
    badHlcs.packedFieldHlcs.columns.hlcIdx = '';
    expect(() => snapshotFromJson(JSON.stringify(badHlcs))).toThrow(/fieldHlcs are not whole/);

    // Half-packed v8 snapshots and v7 snapshots missing plain cards/fieldHlcs fail fast.
    const halfPacked = structuredClone(parsed) as Record<string, unknown>;
    delete halfPacked.packedFieldHlcs;
    expect(() => snapshotFromJson(JSON.stringify(halfPacked))).toThrow(/incomplete/);

    const missingPlain = structuredClone(parsed) as Record<string, unknown>;
    delete missingPlain.packedCards;
    delete missingPlain.packedFieldHlcs;
    expect(() => snapshotFromJson(JSON.stringify(missingPlain))).toThrow(/v7 cards\/fieldHlcs/);
  });
});
