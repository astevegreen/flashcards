import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import { serializeCollectionState, type SerializedCollectionState } from '@flash/core/snapshot';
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

/** A snapshot of `log` in the current format, or as a version 2 build wrote it (before #146). */
export function snapshotOf(log: FlashEvent[], formatVersion?: number): LocalSnapshotRecord {
  const state = applyEvents(createEmptyState(), log);
  const current = serializeCollectionState(state, { [DEVICE]: log.length });
  const snapshot: SerializedCollectionState =
    formatVersion === undefined ? current : { ...current, formatVersion };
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
