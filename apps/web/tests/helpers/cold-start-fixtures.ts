import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import {
  serializeCollectionState,
  serializeLocalSnapshot,
  SERIALIZED_STATE_FORMAT_VERSION,
} from '@flash/core/snapshot';
import type { LocalSnapshotRecord } from '@flash/platform';

export const DEVICE = 'web-a';

/** A device's log: the sample decks, then a settings change (it writes a deck settings register). */
export function deviceLog(): FlashEvent[] {
  const factory = createEventFactory(DEVICE, 0, createHlcState(DEVICE, 0));
  const seed = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
  const deck = seed.find((e) => e.type === 'DeckCreated');
  if (deck?.type !== 'DeckCreated') throw new Error('no sample deck');
  const change = factory.create(
    'DeckSettingsChanged',
    { deck_id: deck.payload.deck_id, settings: { new_cards_per_day: 5 } },
    SAMPLE_SEED_EPOCH_MS + 60_000,
  );
  return [...seed, change];
}

/**
 * A snapshot of `log` as this build saves it (packed), or as a build of `formatVersion` did: plain
 * up to format 6, as version 2 (before #146) was.
 */
export function snapshotOf(log: FlashEvent[], formatVersion?: number): LocalSnapshotRecord {
  const state = applyEvents(createEmptyState(), log);
  const version = formatVersion ?? SERIALIZED_STATE_FORMAT_VERSION;
  const serialize =
    formatVersion === undefined || version > SERIALIZED_STATE_FORMAT_VERSION
      ? serializeLocalSnapshot
      : serializeCollectionState;
  const snapshot = {
    ...serialize(state, { [DEVICE]: log.length }),
    formatVersion: version,
  };
  return { snapshot, localSeq: log.length, savedAt: 1 };
}

/** `log` plus a later settings change on its deck: replaying it gives 9 new cards a day, not 5. */
export function logWithLaterChange(log: FlashEvent[]): FlashEvent[] {
  const deck = log.find((e) => e.type === 'DeckCreated');
  if (!deck) throw new Error('no sample deck');
  const { deck_id } = deck.payload as { deck_id: string };
  const factory = createEventFactory(
    DEVICE,
    log.length,
    createHlcState(DEVICE, SAMPLE_SEED_EPOCH_MS + 120_000),
  );
  const later = factory.create(
    'DeckSettingsChanged',
    { deck_id, settings: { new_cards_per_day: 9 } },
    SAMPLE_SEED_EPOCH_MS + 120_000,
  );
  return [...log, later];
}
