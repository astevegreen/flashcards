import * as fc from 'fast-check';
import type { createEventFactory } from '../../src/events/replay.ts';
import type { EventPayloadMap, FlashEvent } from '../../src/events/types.ts';
import type { DeckSettings, NewCardOrder } from '../../src/model/types.ts';

/** The two deck settings the create-versus-change property tests (#136, #146) write. */
export type CreateSettings = Pick<DeckSettings, 'new_card_order' | 'new_cards_per_day'>;

type Factory = ReturnType<typeof createEventFactory>;

const settingsArb = fc.record(
  {
    new_card_order: fc.constantFrom<NewCardOrder>('source', 'random'),
    new_cards_per_day: fc.integer({ min: 1, max: 50 }),
  },
  { requiredKeys: [] },
);

/** One device's `DeckCreated` or `DeckSettingsChanged`, with or without settings. */
export function deckSettingsActionArb(deviceCount: number) {
  return fc.record({
    kind: fc.constantFrom('create' as const, 'change' as const),
    device: fc.integer({ min: 0, max: deviceCount - 1 }),
    settings: settingsArb,
    withSettings: fc.boolean(),
    dt: fc.integer({ min: -5_000, max: 60_000 }),
  });
}

export type DeckSettingsAction =
  ReturnType<typeof deckSettingsActionArb> extends fc.Arbitrary<infer A> ? A : never;

/**
 * The interleaved log: `first` creates the deck at `t0`, then each action is a create or a
 * settings change by its device at a clock moved by `dt` (it may go back: skewed clocks).
 */
export function buildDeckSettingsLog(opts: {
  factories: readonly Factory[];
  first: Factory;
  actions: readonly DeckSettingsAction[];
  deckId: string;
  createPayload: (settings?: Partial<CreateSettings>) => EventPayloadMap['DeckCreated'];
  t0: number;
}): FlashEvent[] {
  const { factories, first, actions, deckId, createPayload, t0 } = opts;
  const events: FlashEvent[] = [first.create('DeckCreated', createPayload(), t0)];
  let clock = t0;
  for (const act of actions) {
    clock += act.dt;
    const f = factories[act.device] ?? first;
    const settings = act.withSettings ? act.settings : undefined;
    events.push(
      act.kind === 'create'
        ? f.create('DeckCreated', createPayload(settings), clock)
        : f.create('DeckSettingsChanged', { deck_id: deckId, settings: settings ?? {} }, clock),
    );
  }
  return events;
}
