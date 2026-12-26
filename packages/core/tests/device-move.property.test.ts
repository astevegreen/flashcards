import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/compare.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getTotalAppliedEventCount,
  type CollectionState,
} from '../src/events/replay.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState, type HlcState } from '../src/hlc.ts';
import { receiveHlc } from '../src/hlc-merge.ts';
import { deriveCardId, deriveNoteId, uuidv7 } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { ReviewRating } from '../src/model/types.ts';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '../src/samples/decks.ts';
import { advanceClockPastOwnEvents } from '../src/sync/device-clock.ts';
import { moveToNewDevice } from '../src/sync/device-move.ts';
import { runSync } from '../src/sync/engine.ts';
import { createInitialSyncCursor, type SyncCursorState } from '../src/sync/types.ts';
import { MemorySyncTransport } from './helpers/memory-sync-transport.ts';

const DECK = 'deck-move';
const LAYOUT = 'layout:vocab-ko:recognition';
const NOTE_KEYS = ['n1', 'n2', 'n3', 'n4'];
const BASE = Date.UTC(2026, 11, 1, 10, 0, 0);

interface Phone {
  deviceId: string;
  state: CollectionState;
  events: FlashEvent[];
  seq: number;
  hlc: HlcState;
  cursor: SyncCursorState;
}

function newPhone(deviceId: string): Phone {
  return {
    deviceId,
    state: createEmptyState(),
    events: [],
    seq: 0,
    hlc: createHlcState(deviceId, BASE),
    cursor: createInitialSyncCursor(),
  };
}

/** Like the storage: an event ID already stored is ignored. */
function store(phone: Phone, events: readonly FlashEvent[]): void {
  const have = new Set(phone.events.map((e) => e.id));
  phone.events.push(...events.filter((e) => !have.has(e.id)));
  applyEvents(phone.state, events);
}

type Factory = ReturnType<typeof createEventFactory>;

function write(phone: Phone, make: (factory: Factory) => FlashEvent): void {
  const factory = createEventFactory(phone.deviceId, phone.seq, phone.hlc);
  const ev = make(factory);
  phone.seq = factory.getSeq();
  phone.hlc = factory.getHlc();
  store(phone, [ev]);
}

async function sync(phone: Phone, remote: MemorySyncTransport, nowMs: number): Promise<void> {
  const result = await runSync({
    transport: remote,
    deviceId: phone.deviceId,
    cursor: phone.cursor,
    localOwnSeq: phone.seq,
    currentTotalEvents: getTotalAppliedEventCount(phone.state),
    canBootstrapFromSnapshot: phone.state.decks.size === 0 && phone.seq === 0,
    maxEventsPerSegment: 4,
    nowMs: () => nowMs,
    getLocalEventsAfterSeq: async (after) =>
      phone.events.filter((e) => e.device === phone.deviceId && e.seq > after),
  });
  expect(result.status).toBe('ok');
  phone.cursor = result.cursor;
  if (result.maxRemoteHlc) phone.hlc = receiveHlc(phone.hlc, result.maxRemoteHlc, nowMs);
  store(phone, result.pulledEvents);
}

/** The database as the backup holds it: the state comes back through a saved local snapshot. */
function backUp(phone: Phone): Phone {
  const saved = serializeCollectionState(phone.state, {
    ...phone.cursor.remoteWatermarks,
    [phone.deviceId]: phone.seq,
  });
  return {
    ...phone,
    state: deserializeCollectionState(structuredClone(saved)),
    events: [...phone.events],
    cursor: structuredClone(phone.cursor),
  };
}

/** What `CapacitorSqliteStorage.replaceDeviceId` writes, with `move` from the real function. */
function restoreAs(backup: Phone, newId: string): Phone {
  const phone = backUp(backup);
  const own = phone.events.filter((e) => e.device === phone.deviceId);
  const move = moveToNewDevice(
    phone.deviceId,
    advanceClockPastOwnEvents({ seq: phone.seq, hlc: phone.hlc }, own),
    phone.cursor,
    newId,
  );
  const copies = own.map((e) => ({ ...e, id: uuidv7(), device: newId }));
  phone.deviceId = newId;
  phone.seq = move.clock.seq;
  phone.hlc = move.clock.hlc;
  phone.cursor = move.cursor ?? createInitialSyncCursor();
  store(phone, copies);
  return phone;
}

/** Everything the user could see, without event IDs, devices, seqs or counts. */
function visible(state: CollectionState): Record<string, unknown> {
  const { unknownEvents, reviewsByCard, ...rest } = serializeCollectionState(
    state,
    {},
    { seenEvents: false },
  );
  const sorted = (list: readonly unknown[]) =>
    list.map((x) => JSON.stringify(x)).sort(compareCodeUnits);
  return {
    ...Object.fromEntries(
      Object.entries(rest).map(([k, v]) => [k, Array.isArray(v) ? sorted(v as unknown[]) : v]),
    ),
    watermarks: undefined,
    totalEvents: undefined,
    reviews: sorted(Object.values(reviewsByCard).flat()),
    unknown: [
      ...new Set(unknownEvents.map((e) => JSON.stringify([e.hlc, e.type, e.payload]))),
    ].sort(compareCodeUnits),
  };
}

const cardOf = (i: number) =>
  deriveCardId(deriveNoteId(DECK, NOTE_KEYS[i % NOTE_KEYS.length] ?? 'n1'), LAYOUT, 0);

function seedDeck(phone: Phone): void {
  write(phone, (f) =>
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Deck',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: BASE,
      },
      BASE,
    ),
  );
  NOTE_KEYS.forEach((key, i) =>
    write(phone, (f) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, key),
          deck_id: DECK,
          source_key: key,
          fields: { word: key, meaning: `meaning ${key}` },
          created_order: i,
        },
        BASE + i + 1,
      ),
    ),
  );
}

function review(phone: Phone, id: string, card: number, rating: ReviewRating, now: number): void {
  write(phone, (f) =>
    f.create(
      'ReviewRecorded',
      {
        review_id: id,
        card_id: cardOf(card),
        rating,
        reviewed_at: now,
        tz_offset: 0,
        duration_ms: 500,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: now + 60_000,
      },
      now,
    ),
  );
}

const reviewIds = (state: CollectionState) =>
  new Set([...state.reviewsByCard.values()].flat().map((r) => r.review_id));

const stepArb = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('review' as const) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('edit' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('undo' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('archive' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('practice' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('raise' as const) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('sync' as const) }) },
);
const stepsArb = fc.array(
  fc.record({
    step: stepArb,
    phone: fc.nat(1),
    pick: fc.nat(30),
    rating: fc.constantFrom<ReviewRating>(1, 2, 3, 4),
  }),
  { maxLength: 14 },
);
type Steps = typeof stepsArb extends fc.Arbitrary<infer T> ? T : never;

class World {
  readonly remote = new MemorySyncTransport();
  readonly written: string[] = [];
  now = BASE + 1000;

  async run(steps: Steps, phones: readonly Phone[]): Promise<void> {
    for (const { step, phone: who, pick, rating } of steps) {
      const phone = phones[who % phones.length];
      if (!phone) continue;
      this.now += 1500;
      const { now } = this;
      const noteId = deriveNoteId(DECK, NOTE_KEYS[pick % NOTE_KEYS.length] ?? 'n1');
      if (step.kind === 'sync') {
        await sync(phone, this.remote, now);
      } else if (step.kind === 'review') {
        const id = `rev-${this.written.length}`;
        this.written.push(id);
        review(phone, id, pick, rating, now);
      } else if (step.kind === 'undo') {
        const target = this.written[pick % Math.max(1, this.written.length)];
        if (target) write(phone, (f) => f.create('ReviewUndone', { review_id: target }, now));
      } else if (step.kind === 'edit') {
        write(phone, (f) =>
          f.create(
            'NoteUpserted',
            {
              note_id: noteId,
              deck_id: DECK,
              source_key: NOTE_KEYS[pick % NOTE_KEYS.length] ?? 'n1',
              fields: { meaning: `edit ${now}` },
            },
            now,
          ),
        );
      } else if (step.kind === 'archive') {
        write(phone, (f) =>
          f.create(rating > 2 ? 'NoteArchived' : 'NoteRestored', { note_id: noteId }, now),
        );
      } else if (step.kind === 'practice') {
        write(phone, (f) =>
          f.create(
            'PracticeRecorded',
            {
              practice_id: `practice-${now}`,
              session_id: 's',
              card_id: cardOf(pick),
              rating,
              practiced_at: now,
            } as never,
            now,
          ),
        );
      } else {
        write(phone, (f) =>
          f.create(
            'NewCardLimitRaised',
            { raise_id: `raise-${now}`, extra: 5, raised_at: now, tz_offset: 0 } as never,
            now,
          ),
        );
      }
    }
  }

  async settle(phones: readonly Phone[]): Promise<void> {
    for (let round = 0; round < 2; round++) {
      for (const phone of phones) {
        this.now += 1000;
        await sync(phone, this.remote, this.now);
      }
    }
  }
}

describe('moveToNewDevice (W04)', () => {
  it('a restored copy and the phone it came from converge with no review lost', async () => {
    await fc.assert(
      fc.asyncProperty(stepsArb, stepsArb, stepsArb, async (before, unbacked, after) => {
        const world = new World();
        const original = newPhone('phone-old');
        seedDeck(original);
        await world.run(before, [original]);
        const backup = backUp(original);
        // The phone goes on after its backup, then both are used.
        await world.run(unbacked, [original]);
        const restored = restoreAs(backup, 'phone-new');
        await world.run(after, [original, restored]);

        const tablet = newPhone('tablet');
        await world.settle([original, restored, tablet]);

        expect(visible(restored.state)).toEqual(visible(original.state));
        expect(visible(tablet.state)).toEqual(visible(original.state));
        expect(reviewIds(tablet.state)).toEqual(new Set(world.written));
        // Both write a run of seq numbers without a gap, which Check database relies on.
        for (const id of ['phone-old', 'phone-new']) {
          const seqs = tablet.events.filter((e) => e.device === id).map((e) => e.seq);
          expect([...seqs].sort((a, b) => a - b)).toEqual(seqs.map((_, i) => i + 1));
        }
      }),
      { numRuns: 60 },
    );
  });

  it('a lost phone’s unsynced reviews reach the other devices from the restored one', async () => {
    await fc.assert(
      fc.asyncProperty(stepsArb, stepsArb, async (before, after) => {
        const world = new World();
        const lost = newPhone('phone-old');
        seedDeck(lost);
        await world.run(before, [lost]);
        const restored = restoreAs(lost, 'phone-new');
        await world.run(after, [restored]);

        const tablet = newPhone('tablet');
        await world.settle([restored, tablet]);

        expect(visible(tablet.state)).toEqual(visible(restored.state));
        expect(reviewIds(tablet.state)).toEqual(new Set(world.written));
      }),
      { numRuns: 60 },
    );
  });

  it('a restored phone that moves to another sync store brings its whole history', async () => {
    const lost = newPhone('phone-old');
    seedDeck(lost);
    review(lost, 'before', 0, 3, BASE + 1000);
    await sync(lost, new MemorySyncTransport(), BASE + 2000);

    const restored = restoreAs(lost, 'phone-new');
    review(restored, 'after', 1, 3, BASE + 3000);
    // What `activateCloudProvider` does: a fresh cursor on an empty store.
    restored.cursor = createInitialSyncCursor();
    const newStore = new MemorySyncTransport();
    await sync(restored, newStore, BASE + 4000);
    const tablet = newPhone('tablet');
    await sync(tablet, newStore, BASE + 5000);

    expect(visible(tablet.state)).toEqual(visible(restored.state));
    expect(reviewIds(tablet.state)).toEqual(new Set(['before', 'after']));
  });

  it('without a new ID, two phones lose a review (the bug this prevents)', async () => {
    const remote = new MemorySyncTransport();
    const original = newPhone('phone-old');
    seedDeck(original);
    await sync(original, remote, BASE + 1000);
    const restored = backUp(original);
    review(original, 'on-original', 0, 3, BASE + 2000);
    review(restored, 'on-restored', 1, 3, BASE + 3000);

    const tablet = newPhone('tablet');
    for (const phone of [original, restored, tablet, original, restored, tablet]) {
      await sync(phone, remote, BASE + 5000);
    }
    expect(reviewIds(tablet.state).size).toBe(1);
  });

  it('writing events again under another device changes nothing the user sees', () => {
    const phone = newPhone('phone-old');
    const factory = createEventFactory(phone.deviceId, 0, phone.hlc);
    const log = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
    const copies = log.map((e) => ({ ...e, id: uuidv7(), device: 'phone-new' }));
    const once = applyEvents(createEmptyState(), log);
    const twice = applyEvents(createEmptyState(), [...copies, ...log]);
    const later = applyEvents(applyEvents(createEmptyState(), log), copies);
    expect(visible(twice)).toEqual(visible(once));
    expect(visible(later)).toEqual(visible(once));
  });

  it('marks as pushed only what was pushed, not what the engine counts as seen', () => {
    const clock = { seq: 9, hlc: createHlcState('phone-old', BASE) };
    const cursor: SyncCursorState = {
      ...createInitialSyncCursor('col-1'),
      lastPushedSeq: 5,
      lastPushedSegment: 2,
      pushedSegments: [{ seg: 2, from_seq: 1, to_seq: 5, count: 5 }],
      remoteWatermarks: { 'phone-old': 9, tablet: 3 },
      remoteSegments: { tablet: 1 },
    };
    const move = moveToNewDevice('phone-old', clock, cursor, 'phone-new');
    expect(move.clock).toEqual({ seq: 9, hlc: { ...clock.hlc, deviceId: 'phone-new' } });
    expect(move.cursor).toEqual({
      ...createInitialSyncCursor('col-1'),
      remoteWatermarks: { 'phone-old': 5, tablet: 3 },
      remoteSegments: { 'phone-old': 2, tablet: 1 },
    });
    expect(cursor.remoteWatermarks['phone-old']).toBe(9);
  });

  it('a copy that never synced gets no cursor', () => {
    const clock = { seq: 3, hlc: createHlcState('phone-old', BASE) };
    const move = moveToNewDevice('phone-old', clock, undefined, 'phone-new');
    expect(move).toEqual({
      clock: { seq: 3, hlc: { ...clock.hlc, deviceId: 'phone-new' } },
    });
  });
});
