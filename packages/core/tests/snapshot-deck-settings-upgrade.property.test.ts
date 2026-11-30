import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/compare.ts';
import {
  applyEvents,
  createEventFactory,
  replayAllEvents,
  type CollectionState,
} from '../src/events/replay.ts';
import {
  deserializeCollectionState,
  SERIALIZED_STATE_FORMAT_VERSION,
  serializeCollectionState,
  snapshotLacksDeckSettingsRecords,
  snapshotNeedsLogReplay,
  type SerializedCollectionState,
} from '../src/events/snapshot.ts';
import type { EventPayloadMap, FlashEvent } from '../src/events/types.ts';
import { compareHlc, createHlcState } from '../src/hlc.ts';
import { FLASH_NAMESPACE_UUID, uuidv5 } from '../src/ids.ts';
import { type DeckSettings, type NewCardOrder } from '../src/model/types.ts';

// #146 follow-up: a snapshot written before #146 kept a `DeckCreated`'s settings in the same
// `deck:<id>:settings:<key>` register as a `DeckSettingsChanged`. Hydrating it and delivering the
// rest must give what a full replay under the new rule gives (a create's settings lose to every
// change), including a concurrent change with a lower HLC than the create.
const DECK = uuidv5(FLASH_NAMESPACE_UUID, 'starter-ko-core');
const T0 = Date.UTC(2026, 10, 29, 1, 0, 0);
const DEVICES = ['dev-a', 'dev-b', 'dev-c'] as const;
const KEYS = ['new_card_order', 'new_cards_per_day'] as const;
type Key = (typeof KEYS)[number];
type Settings = Pick<DeckSettings, Key>;

function createPayload(settings?: Partial<Settings>): EventPayloadMap['DeckCreated'] {
  return {
    deck_id: DECK,
    name: 'Korean core',
    note_type_id: 'preset:vocab-ko',
    language: 'ko',
    ...(settings ? { settings } : {}),
  };
}

function settingsOf(ev: FlashEvent): Partial<Settings> | undefined {
  if (ev.type !== 'DeckCreated' && ev.type !== 'DeckSettingsChanged') return undefined;
  return (ev.payload as { settings?: Partial<Settings> }).settings;
}

function latestBy<T extends FlashEvent>(events: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const ev of events) if (!best || compareHlc(ev.hlc, best.hlc) > 0) best = ev;
  return best;
}

/** What a full replay of `events` gave before #146: plain LWW over creates and changes alike. */
function legacyWinner(events: readonly FlashEvent[], key: Key): FlashEvent | undefined {
  return latestBy(events.filter((ev) => settingsOf(ev)?.[key] !== undefined));
}

/**
 * The snapshot a build before #146 wrote after replaying `events`: format 2, no
 * `deck:<id>:created:<key>` register, and each settings register (and value) from whichever create
 * or change set the key last. Every other part of the state is the same under both rules.
 */
function legacySnapshot(events: readonly FlashEvent[]): SerializedCollectionState {
  const snap = serializeCollectionState(replayAllEvents(events));
  snap.formatVersion = 2;
  const fieldHlcs = Object.fromEntries(
    Object.entries(snap.fieldHlcs).filter(([k]) => !k.startsWith(`deck:${DECK}:created:`)),
  );
  const deck = snap.decks.find((d) => d.id === DECK);
  for (const key of KEYS) {
    const winner = legacyWinner(events, key);
    if (!winner || !deck) continue;
    fieldHlcs[`deck:${DECK}:settings:${key}`] = winner.hlc;
    (deck.settings as Record<Key, unknown>)[key] = settingsOf(winner)?.[key];
  }
  snap.fieldHlcs = Object.fromEntries(
    Object.keys(fieldHlcs)
      .sort(compareCodeUnits)
      .map((k) => [k, fieldHlcs[k] ?? '']),
  );
  return JSON.parse(JSON.stringify(snap)) as SerializedCollectionState;
}

function observe(st: CollectionState): Settings | undefined {
  const s = st.decks.get(DECK)?.settings;
  return s && { new_card_order: s.new_card_order, new_cards_per_day: s.new_cards_per_day };
}

function hydrateThenApply(snap: SerializedCollectionState, tail: readonly FlashEvent[]) {
  const st = deserializeCollectionState(snap);
  applyEvents(st, [...tail]);
  return st;
}

/**
 * True when the prefix keeps enough in a pre-#146 snapshot for hydration alone to be exact (see
 * `restoreDeckCreateSettingsRecords`): for each key, a change set it last, or the latest create
 * set it last and no change ever set it. Otherwise only a replay of the full log is exact.
 */
function upgradeIsExact(prefix: readonly FlashEvent[]): boolean {
  const latestCreate = latestBy(prefix.filter((ev) => ev.type === 'DeckCreated'));
  return KEYS.every((key) => {
    const winner = legacyWinner(prefix, key);
    if (!winner || winner.type === 'DeckSettingsChanged') return true;
    const changed = prefix.some(
      (ev) => ev.type === 'DeckSettingsChanged' && settingsOf(ev)?.[key] !== undefined,
    );
    return !changed && winner.id === latestCreate?.id;
  });
}

function factories() {
  return DEVICES.map((d, i) => createEventFactory(d, 0, createHlcState(d, T0 + (i - 1) * 900)));
}

describe('hydrating a snapshot from before #146 (deck create settings)', () => {
  it('a concurrent change with a lower HLC than the create still wins after hydration', () => {
    const [a, b] = factories();
    if (!a || !b) throw new Error('no factory');
    // dev-b, offline, sets Random first; dev-a later creates the deck with the Settings order.
    const changedB = b.create(
      'DeckSettingsChanged',
      { deck_id: DECK, settings: { new_card_order: 'random' } },
      T0 + 1_000,
    );
    const createdA = a.create(
      'DeckCreated',
      createPayload({ new_card_order: 'source' }),
      T0 + 3_000,
    );
    expect(compareHlc(changedB.hlc, createdA.hlc)).toBeLessThan(0);
    const full = replayAllEvents([createdA, changedB]);
    expect(full.decks.get(DECK)?.settings.new_card_order).toBe('random');

    const old = legacySnapshot([createdA]);
    expect(old.fieldHlcs[`deck:${DECK}:settings:new_card_order`]).toBe(createdA.hlc);
    expect(snapshotLacksDeckSettingsRecords(old)).toBe(true);
    expect(snapshotNeedsLogReplay(old)).toBe(true);
    expect(observe(hydrateThenApply(old, [changedB]))).toEqual(observe(full));

    // The same registers read as format 3 (a change, not a create) keep the bug #146 fixed.
    const misread = { ...old, formatVersion: SERIALIZED_STATE_FORMAT_VERSION };
    expect(hydrateThenApply(misread, [changedB]).decks.get(DECK)?.settings.new_card_order).toBe(
      'source',
    );

    // Saved again, it is a format 3 snapshot that needs no log replay.
    const resaved = serializeCollectionState(deserializeCollectionState(old));
    expect(resaved.formatVersion).toBe(3);
    expect(snapshotNeedsLogReplay(resaved)).toBe(false);
    expect(resaved.fieldHlcs[`deck:${DECK}:created:new_card_order`]).toBe(createdA.hlc);
    expect(resaved.fieldHlcs[`deck:${DECK}:settings:new_card_order`]).toBeUndefined();
  });

  it('a newer create still beats an older create the snapshot holds', () => {
    const [a, b] = factories();
    if (!a || !b) throw new Error('no factory');
    const createdA = a.create('DeckCreated', createPayload({ new_card_order: 'random' }), T0);
    const createdB = b.create(
      'DeckCreated',
      createPayload({ new_card_order: 'source' }),
      T0 + 5_000,
    );
    const full = replayAllEvents([createdA, createdB]);
    expect(full.decks.get(DECK)?.settings.new_card_order).toBe('source');
    expect(observe(hydrateThenApply(legacySnapshot([createdA]), [createdB]))).toEqual(
      observe(full),
    );
  });

  it('a register a change set stays a change: an older change or a create still loses', () => {
    const [a, b] = factories();
    if (!a || !b) throw new Error('no factory');
    const createdA = a.create('DeckCreated', createPayload(), T0);
    const changedA = a.create(
      'DeckSettingsChanged',
      { deck_id: DECK, settings: { new_card_order: 'random', new_cards_per_day: 7 } },
      T0 + 5_000,
    );
    const olderChangeB = b.create(
      'DeckSettingsChanged',
      { deck_id: DECK, settings: { new_card_order: 'source' } },
      T0 + 1_000,
    );
    const createdB = b.create(
      'DeckCreated',
      createPayload({ new_card_order: 'source', new_cards_per_day: 30 }),
      T0 + 9_000,
    );
    const tail = [olderChangeB, createdB];
    const full = replayAllEvents([createdA, changedA, ...tail]);
    expect(observe(full)).toEqual({ new_card_order: 'random', new_cards_per_day: 7 });
    expect(observe(hydrateThenApply(legacySnapshot([createdA, changedA]), tail))).toEqual(
      observe(full),
    );
  });

  it('a format 3 snapshot round-trips unchanged and needs no log replay', () => {
    const [a, b] = factories();
    if (!a || !b) throw new Error('no factory');
    const events = [
      a.create('DeckCreated', createPayload({ new_card_order: 'random' }), T0),
      b.create('DeckSettingsChanged', { deck_id: DECK, settings: { new_cards_per_day: 9 } }, T0),
      b.create('DeckCreated', createPayload({ new_cards_per_day: 40 }), T0 + 2_000),
    ];
    const snap = serializeCollectionState(replayAllEvents(events));
    expect(snap.formatVersion).toBe(3);
    expect(snapshotNeedsLogReplay(snap)).toBe(false);
    const json = JSON.parse(JSON.stringify(snap)) as SerializedCollectionState;
    const again = serializeCollectionState(deserializeCollectionState(json));
    expect(again).toEqual(snap);
    expect(again.fieldHlcs[`deck:${DECK}:created:new_card_order`]).toBeDefined();
    expect(again.fieldHlcs[`deck:${DECK}:settings:new_cards_per_day`]).toBeDefined();
  });

  it('a format 2 snapshot without deck settings registers needs no log replay', () => {
    const [a] = factories();
    if (!a) throw new Error('no factory');
    const snap = legacySnapshot([a.create('DeckCreated', createPayload(), T0)]);
    expect(snapshotLacksDeckSettingsRecords(snap)).toBe(false);
  });

  const settingsArb = fc.record(
    {
      new_card_order: fc.constantFrom<NewCardOrder>('source', 'random'),
      new_cards_per_day: fc.integer({ min: 1, max: 50 }),
    },
    { requiredKeys: [] },
  );
  const actionArb = fc.record({
    kind: fc.constantFrom('create' as const, 'change' as const),
    device: fc.integer({ min: 0, max: DEVICES.length - 1 }),
    settings: settingsArb,
    withSettings: fc.boolean(),
    dt: fc.integer({ min: -5_000, max: 60_000 }),
  });

  it('hydrating a pre-#146 snapshot of a prefix and applying the tail equals a full replay', () => {
    let exactRuns = 0;
    fc.assert(
      fc.property(
        fc.array(actionArb, { minLength: 1, maxLength: 20 }),
        fc.integer({ min: 0, max: DEVICES.length - 1 }),
        fc.nat(),
        fc.integer({ min: 1, max: 100_000 }),
        (actions, firstDevice, cutAt, seed) => {
          const fs = factories();
          const f0 = fs[firstDevice] ?? fs[0];
          if (!f0) throw new Error('no factory');
          const events: FlashEvent[] = [f0.create('DeckCreated', createPayload(), T0)];
          let clock = T0;
          for (const act of actions) {
            clock += act.dt;
            const f = fs[act.device] ?? f0;
            const settings = act.withSettings ? act.settings : undefined;
            events.push(
              act.kind === 'create'
                ? f.create('DeckCreated', createPayload(settings), clock)
                : f.create(
                    'DeckSettingsChanged',
                    { deck_id: DECK, settings: settings ?? {} },
                    clock,
                  ),
            );
          }
          // Delivery order: a seeded shuffle, so the tail holds lower-HLC events too.
          let x = seed;
          const order = events
            .map((ev) => {
              x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
              return { ev, k: x };
            })
            .sort((p, q) => p.k - q.k)
            .map((p) => p.ev);
          const cut = 1 + (cutAt % order.length);
          const prefix = order.slice(0, cut);
          const tail = order.slice(cut);
          const full = observe(replayAllEvents(events));
          const old = legacySnapshot(prefix);

          // What the engine and the cold start do when they have the log: replay it. Exact.
          if (snapshotNeedsLogReplay(old)) {
            expect(observe(replayAllEvents([...prefix, ...tail]))).toEqual(full);
          }
          // Hydration alone is exact whenever the old snapshot kept the facts it needs.
          if (upgradeIsExact(prefix)) {
            exactRuns++;
            const hydrated = hydrateThenApply(old, tail);
            expect(observe(hydrated)).toEqual(full);
            // Re-saved and hydrated again, a format 3 snapshot gives the same state.
            const resaved = serializeCollectionState(hydrated);
            expect(resaved.formatVersion).toBe(3);
            expect(observe(deserializeCollectionState(resaved))).toEqual(full);
          }
        },
      ),
      { numRuns: 300 },
    );
    expect(exactRuns).toBeGreaterThan(100);
  });
});
